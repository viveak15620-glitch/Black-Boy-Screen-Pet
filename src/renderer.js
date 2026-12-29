import * as THREE from 'three';
import { createCharacter, buildTable, buildChai, buildHammer, buildRose, buildSpiderMask,
  buildBed, buildSanta, buildChristmasTree, buildSnowman, buildHouse, buildAunty, buildSnowGround, buildSnowfall, buildFullSnowfall, footprintTexture, snowTopY } from './character.js';
import { planSleep, sleepAngles, bedZone, overBed, isSleepMode,
  SLEEP_POSE, STRETCH_POSE, coldPose, SLEEP_DUR, CLIMB_DUR, WAKE_DUR, COLD_DUR } from './sleep.js';
import { ignoreStage, nextAutoDelay, pickAutoAction, flirtEmotion } from './emotes.js';
import { overEllipse, modeExpired, createDragTracker, characterZone, bodyHit, walkStep, stallExpired, pauseExpired } from './interaction.js';
import { couplePlan, handHold, roseArm, PROPOSE_POSE, hugSway, COUPLE_HALF_SPACING_PX } from './couple.js';

const VERSION = 'FINAL 83';
let debugOn = false;
let lastAction = '-';
let lastErrorAt = 0;
// Never die silently: surface runtime errors in the bubble (throttled)
// and keep the loop alive.
function reportError(where, err) {
  console.error('[Black Boy]', where, err);
  const now = performance.now() / 1000;
  if (now - lastErrorAt > 10) {
    lastErrorAt = now;
    try { say('Oops, chhoti si gadbad 😅', 2.2); } catch { /* bubble not ready */ }
  }
}
window.addEventListener('error', (e) => reportError('window', e.error || e.message));
// FINAL 3: ping main immediately so "renderer not ready" in the
// terminal truly means the module/preload died, not slow setup.
window.petAPI?.ready?.();
if (!window.petAPI) console.error('[Black Boy] petAPI missing - preload failed!');

// ---------- Setup ----------
const canvas = document.getElementById('scene');
const fx = document.getElementById('fx');
const fxCtx = fx.getContext('2d');
const bubbleEl = document.getElementById('bubble');
const bubbleText = document.getElementById('bubble-text');
const emotesEl = document.getElementById('emotes');
const debugEl = document.getElementById('debug');

// FINAL: full-screen transparent overlay covering the workArea
// (screen minus Dock/menu bar). Coordinates ARE workArea pixels.
// Clicks pass through everywhere except on the character: main polls
// the global cursor against the zones reported from here and arms /
// disarms click-through; forwarded mousemove here is a second arming
// path. No small following window, no box.
const initQ = new URLSearchParams(location.search);
const qNum = (k, d) => { const raw = initQ.get(k); const v = Number(raw); return raw !== null && Number.isFinite(v) && v >= 0 ? v : d; };
let W = qNum('sw', window.innerWidth), H = qNum('sh', window.innerHeight);
let ignoreNow = true; // click-through state, for debug overlay
let bubbleLastX = -9999, bubbleLastY = -9999;
let snowGround = null; // winter snow strip (built after props, rebuilt on resize)
let lastZoneSent = 0, lastZoneKey = ''; // grab-zone reporting (see reportZones)
// Lag fix: the overlay window is full-screen, so rendering at retina
// DPR 2 means shading ~4x the pixels for a 168px pet. Cap at 1.25 —
// still crisp at pet size, far less GPU/compositing load on a MacBook Air.
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
// Camera window into virtual screen space: left/right in screen px,
// bottom/top in px-from-bottom (workArea coords).
const camera = new THREE.OrthographicCamera(0, W, H, 0, -1000, 1000);
camera.position.z = 500;

// Softer light rig (hair-shine fix): the old 2.4 key + 1.1 pink rim at
// 1.12 exposure blew white patches into the black hair and washed the
// clothes. Gentler key/fill/rim keeps colours rich and hair black.
scene.add(new THREE.HemisphereLight(0xfff4e6, 0x3a4055, 0.95));
const key = new THREE.DirectionalLight(0xffffff, 1.55); key.position.set(300, 600, 600); scene.add(key);
const fill = new THREE.DirectionalLight(0xcfe0ff, 0.55); fill.position.set(-500, 200, 500); scene.add(fill);
const rim = new THREE.DirectionalLight(0xffd9ec, 0.6); rim.position.set(0, 400, -600); scene.add(rim);

function resize() {
  W = window.innerWidth; H = window.innerHeight;
  renderer.setSize(W, H);
  fx.width = W; fx.height = H;
  camera.left = 0; camera.right = W;
  camera.bottom = 0; camera.top = H;
  camera.updateProjectionMatrix();
  bubbleLastX = -9999;
  lastZoneKey = ''; // re-report zones in the new size
  if (typeof rebuildSnow === 'function' && snowGround) rebuildSnow();
}
window.addEventListener('resize', resize);
window.petAPI?.onWindowState?.((s) => {
  if (s.screenW && (s.screenW !== W || s.screenH !== H)) resize();
});
window.petAPI?.onIgnoreState?.((s) => { ignoreNow = s; });
resize();

// Soft ellipse shadow texture
function shadowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.34)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
const shadowTex = shadowTexture();
function makeShadow() {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 0.32),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
  );
  m.position.z = -30;
  scene.add(m);
  return m;
}

// ---------- Characters & props ----------
const boy = createCharacter('boy', (m) => say(m, 4));
const girl = createCharacter('girl', (m) => say(m, 4));
girl.root.visible = false;
scene.add(boy.root, girl.root);
const boyShadow = makeShadow();
const girlShadow = makeShadow();
girlShadow.visible = false;

const table = buildTable(); scene.add(table);
const chai = buildChai(); boy.anchors.handR.add(chai); chai.position.set(0, 0.1, 0.08);
const hammer = buildHammer(); boy.anchors.handR.add(hammer);
const rose = buildRose(); boy.anchors.handR.add(rose);
const mask = buildSpiderMask(); boy.anchors.head.add(mask); mask.scale.setScalar(1.12);
const bed = buildBed(); scene.add(bed);
let santa = null, santaState = null, santaTimer = 3.5, giftTimer = 0, santaDir = 1, santaCount = 0;
try { santa = buildSanta(); scene.add(santa); }
catch (e) { console.error('[blackboy] santa build failed', e); santa = null; }
let trees = [];
let snowman = null, snowmanL = null, house = null;
let smokeOn = true, houseTimer = 70;
const aunty = buildAunty(); aunty.visible = false; aunty.scale.setScalar(68); scene.add(aunty);
let snowmanTimer = 55;   // he goes to maintain the snowman sometimes
const fallingGifts = [];
const snowfall = buildSnowfall(); scene.add(snowfall);
// FINAL 5: gentle full-screen snowfall (Antigravity-style), default ON.
let fullSnowOn = true;
let snowStyle = 'crystal';   // Harsh picked #5 Crystal Flakes
let fullSnow = null;
function rebuildFullSnow() {
  if (fullSnow) scene.remove(fullSnow);
  fullSnow = buildFullSnowfall(W, H, snowStyle);
  scene.add(fullSnow);
}
// Winter snow ground along the bottom (visual only, click-through:
// it is never in the reported click zones, so clicks pass through it).
function rebuildSnow() {
  if (snowGround) { scene.remove(snowGround); }
  snowGround = buildSnowGround(W);
  scene.add(snowGround);
  for (const tr of trees) scene.remove(tr);
  trees = [];
  const grove = [
    { x: W - 58, s: 66, seed: 5 }, { x: W - 150, s: 46, seed: 9 },
    { x: 58, s: 46, seed: 7 }   // one small tree, left corner
  ];
  for (const tdef of grove) {
    const tr = buildChristmasTree(tdef.seed);
    tr.scale.setScalar(tdef.s);
    tr.position.set(tdef.x, 5, -42);   // behind the bed corner
    scene.add(tr);
    trees.push(tr);
  }
  if (snowman) scene.remove(snowman);
  snowman = buildSnowman();
  snowman.scale.setScalar(40);                 // smaller than small tree
  snowman.position.set(W - 222, 4, -40);
  scene.add(snowman);
  if (snowmanL) scene.remove(snowmanL);
  snowmanL = buildSnowman();
  snowmanL.scale.setScalar(40);
  snowmanL.position.set(128, 4, -40);          // left side, by left tree
  scene.add(snowmanL);
  if (house) scene.remove(house);
  house = buildHouse();
  house.scale.setScalar(74);
  house.position.set(232, 3, -44);             // small house, left side
  scene.add(house);
  rebuildFullSnow();
}
rebuildSnow();
// Pressed footprints where he walks in the snow (pool, fading).
const footprintTex = footprintTexture();
const footprints = [];
for (let i = 0; i < 36; i++) {
  const fp = new THREE.Mesh(new THREE.PlaneGeometry(23, 34),
    new THREE.MeshBasicMaterial({ map: footprintTex, transparent: true, opacity: 0, depthWrite: false }));
  fp.position.z = -16;
  fp.visible = false;
  scene.add(fp);
  footprints.push({ mesh: fp, life: 0 });
}
// Snow puff: little snow kicks up sideways when a foot lands.
const puffs = [];
const ballTex = (() => {   // soft shaded snowball, not a flat dot
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(24, 22, 3, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.55, 'rgba(238,245,255,0.95)');
  grad.addColorStop(0.85, 'rgba(195,214,240,0.55)');
  grad.addColorStop(1, 'rgba(180,200,232,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();
for (let i = 0; i < 90; i++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 6),
    new THREE.MeshBasicMaterial({ map: ballTex, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; m.position.z = 8; scene.add(m);
  puffs.push({ mesh: m, vx: 0, vy: 0, life: 0 });
}
let puffIdx = 0;
// Chimney smoke pool (soft grey-white puffs)
const smokes = [];
for (let i = 0; i < 26; i++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: ballTex, color: 0xdfe6ee, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; scene.add(m);
  smokes.push({ mesh: m, vx: 0, vy: 0, life: 0 });
}
let smokeIdx = 0, smokeTimer = 0;
// Breath fog: soft white vapour puffs from his mouth.
const breaths = [];
for (let i = 0; i < 40; i++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: ballTex, color: 0xf4f8ff, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; scene.add(m);
  breaths.push({ mesh: m, vx: 0, vy: 0, life: 0, max: 1 });
}
let breathIdx = 0;
function puffBreath(x, y, dir, strong) {
  const b = breaths[breathIdx++ % breaths.length];
  b.mesh.position.set(x, y, 14);
  b.vx = dir * (strong ? 55 + Math.random() * 35 : 16 + Math.random() * 12);
  b.vy = 6 + Math.random() * 8;
  b.max = strong ? 0.9 : 1.3; b.life = b.max;
  b.mesh.visible = true;
}
function puffSnow(x, y, big = false) {
  const n = big ? 30 : 5;   // chhoti alag-alag balls, badal nahi
  for (let i = 0; i < n; i++) {
    const p = puffs[puffIdx++ % puffs.length];
    const side = i % 2 === 0 ? -1 : 1;              // from the sides
    p.mesh.position.set(x + side * (big ? 16 + Math.random() * 16 : 6 + Math.random() * 6), y + 2, 8);
    p.vx = side * (big ? 45 + Math.random() * 85 : 14 + Math.random() * 30);
    p.vy = (big ? 95 : 30) + Math.random() * (big ? 95 : 42);   // tossed higher
    p.life = 0.55 + Math.random() * (big ? 0.55 : 0.3);
    p.mesh.scale.setScalar((big ? 0.9 : 0.32) + Math.random() * (big ? 1.5 : 0.3));
    p.mesh.visible = true;
  }
}
let footprintIdx = 0, footprintSide = 1, lastFootprintX = 0;
function stampFootprint(x, dir = 1) {
  const fp = footprints[footprintIdx++ % footprints.length];
  footprintSide *= -1;
  fp.mesh.position.set(x + footprintSide * 9, snowTopY(x) - 6, 4);
  // Lie flat on the snow: toe points the way he walks, squashed
  // vertically so it reads as pressed into the ground, not standing.
  fp.mesh.rotation.z = (dir >= 0 ? -Math.PI / 2 : Math.PI / 2) + footprintSide * 0.12;
  fp.mesh.scale.set(1, 0.55, 1);
  fp.mesh.visible = true;
  fp.life = 7;   // fades away after a few seconds
  puffSnow(x + footprintSide * 9, snowTopY(x));
}

// ---------- State ----------
const FLOOR = 9;                 // px above workArea bottom (workArea already excludes the Dock)
let sizeMul = 1;                  // Medium default (smaller than before)
const BASE_PX = 146;   // FINAL 18: smaller boy, room for trees
let fpsCap = 30;
let paused = false;
let pausedSince = null;        // FINAL 2: pause must never stick forever
let lastFrameWall = performance.now() / 1000;
let contextLost = false;
let followCursor = false;      // double-click boy: he follows the cursor
let lastDragEvent = '-';
let lastBoyClickAt = -9, lastBoyClickX = 0, lastBoyClickY = 0;

function unitPx() { return (BASE_PX * sizeMul) / 2.35; } // px per character unit
function heightPx() { return BASE_PX * sizeMul; }

const B = {
  x: W * 0.5, y: FLOOR, vy: 0, dir: 1, rotY: 0, rotZ: 0, scaleExtra: 1,
  mode: 'idle', modeT: 0, phase: 0, walkTarget: null, walkSpeed: 74, amt: 0,
  emotion: 'happy', emotionT: 0, lastInteract: performance.now() / 1000,
  nextAuto: nextAutoDelay(true), lastAuto: null, flirtIdx: 0,
  askStage: 0, depthT: 0,
  corner: 1, bonked: 0, tableX: 0,
  sleepPlan: null, lieK: 0, bedScale: 0, climbFromX: 0, climbFromY: 0,
  couple: couplePlan(1)        // side assignment for the girl sequence
};
const G = { x: -200, y: FLOOR, dir: 1, rotY: 0, phase: 0, active: false, emotion: 'happy', strideFactor: 0.6 };

const flirtLines = [
  'Tum smile karo to din ban jata hai 💖',
  'Itna kaam mat karo, nazar lag jayegi 😏💕',
  'Itne cute kyun ho tum? 😳',
  'Meri taraf dekho na... bas ek baar 👀💕',
  'Tumhare bina screen khaali lagti hai 🥺',
  'Dil wala emoji sirf tumhare liye ❤️',
  'Kya mast din hai! ✨',
  'Hehe, aur pet karo 💖',
  'Tum has do to main dance kar dunga 🕺',
  'Chai piyoge? ☕'
];
const happyLines = ['Annyeong! Main aa gaya! 👋', 'Aaj kuch mast karte hain ✨', 'Screen saj gayi na? 😎', 'Main yahin hoon, tension free 🎵'];
let lineIdx = 0;

// ---------- Bubble & emotes ----------
let bubbleUntil = 0, bubbleWho = 'boy', bubblePop = 0;
function say(text, dur = 3, who = 'boy') {
  bubbleText.textContent = text;
  // If the frame loop has not positioned the bubble yet (or died),
  // park it bottom-centre so messages/errors are never invisible.
  if (bubbleLastX < -9000) {
    bubbleEl.style.transform =
      `translate(${W / 2}px, ${H - 190}px) translate(-50%, -100%) scale(1)`;
  }
  bubbleWho = who;
  bubbleUntil = performance.now() / 1000 + dur;
  bubblePop = 0;
  bubbleEl.classList.add('show');
}
const emotePool = [];
for (let i = 0; i < 26; i++) {
  const el = document.createElement('div');
  el.className = 'emote'; el.style.opacity = '0';
  emotesEl.appendChild(el);
  emotePool.push({ el, life: 0, x: 0, y: 0, vx: 0, vy: 0 });
}
function spawnEmote(char, x, y, spread = 26) {
  const e = emotePool.find(p => p.life <= 0);
  if (!e) return;
  e.el.textContent = char;
  e.life = 1.6; e.x = x + (Math.random() - 0.5) * spread; e.y = y;
  e.vx = (Math.random() - 0.5) * 22; e.vy = 46 + Math.random() * 30;
}
function burst(chars, x, y, n = 6) {
  for (let i = 0; i < n; i++) spawnEmote(chars[i % chars.length], x, y, 70);
}
function headScreen(who) {
  if (who === 'aunty') return { x: 252, y: H - 72 };
  if (who !== 'girl' && B.sleepPlan && (B.mode === 'sleepBed' || B.mode === 'climbBed')) {
    return { x: B.sleepPlan.headX, y: H - (B.sleepPlan.mattressY + heightPx() * 0.52) };
  }
  const c = who === 'girl' ? G : B;
  return { x: c.x, y: H - (c.y + heightPx() * 0.98) };
}

// ---------- Emotions (whole-body; face texture is baked) ----------
function setEmotion(name, dur = 3.2) {
  B.emotion = name; B.emotionT = dur;
}
function emotionPose(p, emotion, t) {
  // Whole-body + real bone expression (face texture is baked).
  switch (emotion) {
    case 'happy': p.bob += Math.abs(Math.sin(t * 3)) * 0.015; break;
    case 'love': // hands clasped up at chest, gentle sway
      p.leanZ += Math.sin(t * 2.6) * 0.06; p.bob += Math.abs(Math.sin(t * 3.4)) * 0.03;
      p.raiseL = Math.max(p.raiseL, 0.24); p.raiseR = Math.max(p.raiseR, 0.24);
      p.armL += 0.22; p.armR += 0.22;
      p.elbowL = 1.28; p.elbowR = 1.28; p.headRoll += Math.sin(t * 2.6) * 0.08; break;
    case 'shy': // hands together low, head down-side, small sway
      p.leanZ += Math.sin(t * 2.2) * 0.05; p.drop += 0.03;
      p.elbowL = 1.05; p.elbowR = 1.05; p.raiseL = Math.max(p.raiseL, 0.16); p.raiseR = Math.max(p.raiseR, 0.16);
      p.armL += 0.18; p.armR += 0.18;
      p.headPitch += 0.14; p.headRoll += 0.1; break;
    case 'wink': p.leanZ -= 0.07; p.headRoll -= 0.14; p.raiseR = Math.max(p.raiseR, 0.3); p.armR += 0.25; p.elbowR = 1.15; break;
    case 'laugh': // arms loose and bouncing, not stiff T
      p.bob += Math.abs(Math.sin(t * 9)) * 0.035; p.leanZ += Math.sin(t * 9) * 0.03;
      p.raiseL = Math.max(p.raiseL, 0.34 + Math.sin(t * 9) * 0.08);
      p.raiseR = Math.max(p.raiseR, 0.34 - Math.sin(t * 9) * 0.08);
      p.elbowL = 0.55; p.elbowR = 0.55;
      p.headPitch -= 0.1; break;
    case 'surprised': // hands fly up-out, palms to camera
      p.squashY += 0.06; p.bob += 0.03;
      p.raiseL = Math.max(p.raiseL, 0.78); p.raiseR = Math.max(p.raiseR, 0.78); p.elbowL = 0.45; p.elbowR = 0.45;
      p.twistL = -1.1; p.twistR = 1.1; break;
    case 'angry': p.leanZ += Math.sin(t * 22) * 0.02; p.raiseL = Math.max(p.raiseL, 0.14); p.raiseR = Math.max(p.raiseR, 0.14); p.armL += 0.15; p.armR += 0.15; p.elbowL = 1.0; p.elbowR = 1.0; p.spineLean += 0.1; break;
    case 'bored': p.drop += 0.07; p.leanX += 0.1; p.leanZ += Math.sin(t * 0.8) * 0.04; p.headPitch += 0.18; p.elbowL = 0.3; p.elbowR = 0.3; break;
    case 'sleepy': p.drop += 0.09; p.leanX += 0.12; p.leanZ += Math.sin(t * 1.1) * 0.05; p.headPitch += 0.3; p.headRoll += Math.sin(t * 1.1) * 0.1; p.elbowL = 0.32; p.elbowR = 0.32; break;
    case 'dizzy': p.leanZ += Math.sin(t * 7) * 0.1; p.raiseL = Math.max(p.raiseL, 0.5); p.raiseR = Math.max(p.raiseR, 0.5); p.elbowL = 0.5; p.elbowR = 0.5; p.headRoll += Math.sin(t * 7) * 0.16; break;
    case 'sad': p.drop += 0.08; p.leanX += 0.11; p.headPitch += 0.28; p.elbowL = 0.35; p.elbowR = 0.35; break;
    case 'smug': p.leanZ -= 0.06; p.squashY += 0.02; p.headRoll -= 0.08; p.raiseR = Math.max(p.raiseR, 0.26); p.armR += 0.2; p.elbowR = 1.2; break;
  }
}

// ---------- Pose system (whole-body + auto-rig bones) ----------
// bob/drop in character units, leanZ = side tilt, leanX = pitch,
// yaw = extra facing wiggle, squashX/squashY = squash & stretch.
// Rig fields (radians): legL/R thigh swing (+forward), kneeL/R bend,
// armL/R swing (+forward), raiseL/R 0=hanging..1=overhead, elbowL/R bend,
// sit 0..1 seated, hipRoll/hipYaw/spineLean/headPitch/headRoll.
const DEFAULT_POSE = {
  bob: 0, drop: 0, leanZ: 0, leanX: 0, yaw: 0, squashY: 1, squashX: 1,
  legL: 0, legR: 0, kneeL: 0.06, kneeR: 0.06,
  armL: 0, armR: 0, raiseL: 0.02, raiseR: 0.02, elbowL: 0.38, elbowR: 0.38,
  elbowSideL: 0, elbowSideR: 0, twistL: 0, twistR: 0,
  sit: 0, hipRoll: 0, hipYaw: 0, spineLean: 0, headPitch: 0, headRoll: 0, headYaw: 0
};
function defaultPose() { return { ...DEFAULT_POSE }; }
// Reset in place — no per-frame allocation in the hot loop (lag fix).
function resetPose(p) { for (const k in DEFAULT_POSE) p[k] = DEFAULT_POSE[k]; return p; }
const poseBoy = defaultPose();
const poseGirl = defaultPose();
const target = defaultPose();
const targetGirl = defaultPose();

// Real walking on the auto-rig, tuned gait: moderate stride, knee bends
// through swing and straightens for foot plant, arms hang clear of the
// jacket and counter-swing with living elbows (bend more as the arm
// comes forward), hips roll/yaw, chest counter-twists (rig.js), head
// stable, body highest at mid-stance and lowest at double support.
// Step style (pair utha kar rakhna): foot LIFTS as the leg swings
// forward (knee bends through mid-swing), then PLANTS flat and straight
// as it takes weight — knee peak is timed to mid-swing and fully
// released before plant, so no dragging through the floor and no knee
// rising to the chest. Girl gets cute SMALL steps: short stride, low
// knee lift, gentle arm swing, skirt-safe hip sway. Boy keeps his
// (mostly fine) gait with a touch less stride/knee for a cleaner plant.
const GAIT = {
  boy:  { stride: 0.44, knee: 0.68, arm: 0.40, bob: 0.028, roll: 0.045 },
  girl: { stride: 0.20, knee: 0.27, arm: 0.12, bob: 0.024, roll: 0.075 } // FINAL 83 cute small steps + sway
};
function walkPose(p, phase, amt, who = 'boy') {
  const g = GAIT[who] || GAIT.boy;
  const s = Math.sin(phase);
  p.legL = s * g.stride * amt;
  p.legR = -s * g.stride * amt;
  p.kneeL = 0.04 + g.knee * Math.pow(Math.max(0, Math.cos(phase - 0.15)), 3) * amt;
  p.kneeR = 0.04 + g.knee * Math.pow(Math.max(0, Math.cos(phase + Math.PI - 0.15)), 3) * amt;
  p.armL = -s * g.arm * amt;
  p.armR = s * g.arm * amt;
  const elbowBase = who === 'girl' ? 0.30 : 0.42;   // girl elbows soft, not stiff
  const elbowSwing = who === 'girl' ? 0.14 : 0.24;
  p.elbowL = elbowBase + Math.max(0, -s) * elbowSwing * amt;
  p.elbowR = elbowBase + Math.max(0, s) * elbowSwing * amt;
  const raiseBase = who === 'girl' ? 0.07 : 0.05; // girl arms clear of sweater/skirt
  p.raiseL = raiseBase + Math.max(0, s) * 0.04 * amt;
  p.raiseR = raiseBase + Math.max(0, -s) * 0.04 * amt;
  p.hipRoll = s * g.roll * amt;
  p.hipYaw = s * 0.075 * amt;
  p.spineLean = 0.05 * amt;
  p.headPitch = -0.025 * amt;                 // eyes level, face visible
  p.bob = Math.abs(s) * g.bob * amt;
  p.squashY = 1 + (Math.abs(s) - 0.5) * 0.012 * amt;
  p.leanZ = s * 0.022 * amt;
  p.yaw = s * 0.03 * amt;
}
// Real wave: upper arm out, forearm UP beside the head, palm facing the
// camera (twist), wagging side to side in the screen plane. The old
// wave bent the elbow forward, so the hand pointed at the camera as a
// horizontal fist with the palm hidden.
function wavePose(p, t, side = 'R') {
  const wag = Math.sin(t * 9);
  p['raise' + side] = 0.7;
  p['arm' + side] = 0.02;
  p['elbow' + side] = 0.08;
  p['elbowSide' + side] = 1.55 + wag * 0.38;
  p['twist' + side] = side === 'R' ? 1.5 : -1.5;
  return wag;
}
function blendPose(cur, tgt, dt, speed = 16) {
  const k = 1 - Math.exp(-dt * speed);
  for (const key in cur) cur[key] += (tgt[key] - cur[key]) * k;
}
function applyPose(c, p) {
  c.body.position.y = p.bob - p.drop;
  c.body.rotation.z = p.leanZ;
  c.body.rotation.x = p.leanX;
  c.body.rotation.y = p.yaw;
  c.squash.scale.set(p.squashX, p.squashY, p.squashX);
  c.setRigPose(p);
}

// ---------- Movement helpers ----------
function walkToward(state, targetX, speed, dt) {
  return walkStep(state, targetX, speed, dt, unitPx());
}
// FINAL 2 self-healing reset: props off, girl off, scale/height sane,
// back on the floor in idle. Used by the watchdog, stall recovery,
// tray actions and petting during a set-piece (clicking him mid-BOO /
// mid-spider used to leave him invisible or stuck at the ceiling).
function resetToFloor(reason) {
  table.visible = false; chai.visible = false; hammer.visible = false;
  mask.visible = false; rose.visible = false;
  bed.visible = false; snowfall.visible = false;
  B.sleepPlan = null; B.lieK = 0; B.bedScale = 0;
  if (G.active) { G.active = false; girl.root.visible = false; girlShadow.visible = false; }
  followCursor = false;
  drag.cancel();
  window.petAPI?.setDragging?.(false);
  B.scaleExtra = 1; B.y = FLOOR; B.vy = 0; B.rotZ = 0;
  boy.root.visible = true;
  B.nextAuto = Math.min(B.nextAuto, 2.5);
  lastDragEvent = 'reset:' + reason;
  setMode('idle');
}
function setMode(mode) { B.mode = mode; B.modeT = 0; }
function interact() {
  B.lastInteract = performance.now() / 1000;
  if (B.mode === 'ask' || B.mode === 'angry' || B.mode === 'bored') setMode('idle');
}

// ---------- Actions ----------
// Instantly clear the bed sequence (other set-pieces, drag, tray).
function cancelBed() {
  if (!B.sleepPlan && B.lieK === 0) return;
  bed.visible = false;
  B.sleepPlan = null; B.lieK = 0; B.bedScale = 0;
  if (B.y < FLOOR) B.y = FLOOR;
}
function doWave() { cancelBed(); setMode('wave'); setEmotion('happy'); say(happyLines[lineIdx++ % happyLines.length], 2.6); }
function doDance() { cancelBed(); setMode('dance'); setEmotion('laugh', 4); say('Dance time! 🎵', 2.4); }
function doTable() { cancelBed(); B.tableX = Math.max(120, Math.min(W - 120, B.x)); setMode('toTable'); }
function doBoo() { cancelBed(); setMode('booRun'); setEmotion('smug', 3); say('Pakad ke dikhao! 😏', 1.6); }
function doHammer() { cancelBed(); B.corner = B.x < W / 2 ? -1 : 1; setMode('toHammer'); say('Corner chalo! 🔨', 1.8); }
function doSpider() { cancelBed(); B.corner = B.x < W / 2 ? -1 : 1; setMode('toSpider'); say('Hero mode! 🕷️', 1.8); }
const GIRLFRIEND_LOCKED = false;  // FINAL 83: new clean girl model approved/integrated, unlocked
function doGirlfriend() {
  if (GIRLFRIEND_LOCKED) { say('Girlfriend shaam ko aayegi 🔒💖', 2.6); setEmotion('shy', 2.6); return; }
  cancelBed(); B.askStage = 0; setMode('ask');
}
function doCold() {
  if (B.mode === 'cold') return;
  cancelBed();
  setMode('cold'); setEmotion('bored', COLD_DUR);
  say('Aaj bahut thanda hai 🥶', 3.2);
}
function doSleep() {
  if (isSleepMode(B.mode)) return;
  if (G.active) { G.active = false; girl.root.visible = false; girlShadow.visible = false; }
  table.visible = false; chai.visible = false; hammer.visible = false;
  mask.visible = false; rose.visible = false;
  B.sleepPlan = planSleep(B.x, W, unitPx() * 0.55, FLOOR);  // FINAL 16: small sleep
  B.bedScale = 0;
  setMode('toBed');
  setEmotion('sleepy', 6);
  say('Neend aa rahi hai... bed lagata hoon 🛏️💤', 3);
}
function wakeBoy() {
  // Clicking him (or the bed) while sleeping wakes him with a stretch.
  if (B.mode === 'sleepBed' || B.mode === 'climbBed') {
    setMode('wakeBed');
    say('Uth gaya! ☀️', 2.2);
  } else if (B.mode === 'toBed') {
    cancelBed(); setMode('idle'); setEmotion('happy', 2);
    say('Theek hai, nahi sota 😅', 2.2);
  }
  interact();
}
const COUPLE_MODES = ['fetchGirl', 'coupleWalk', 'coupleStand', 'propose', 'hugSpin', 'girlLeave'];
function doPet() {
  if (isSleepMode(B.mode)) { wakeBoy(); return; }
  interact();
  B.scaleExtra = 1;                 // never pet him while BOO-shrunk invisible
  boy.root.visible = true;
  setEmotion('love', 2.6);
  say(flirtLines[lineIdx++ % flirtLines.length], 3);
  const h = headScreen('boy');
  burst(['💖', '❤️', '✨', '🫰'], h.x, h.y + 30, 7);
  if (COUPLE_MODES.includes(B.mode)) return;  // don't break the sequence
  if (['spiderClimb', 'spiderHang', 'spiderDrop', 'hammer', 'booHide', 'booRun', 'tableSit', 'cold'].includes(B.mode)) {
    resetToFloor('pet-during-setpiece');
    return;
  }
  if (B.mode === 'idle' || B.mode === 'walk') setMode('pet');
}

// Crack + web drawing on fx canvas
let crack = null; // {x, y, born, seed[]}
function drawCrack(now) {
  if (!crack) return;
  const age = now - crack.born;
  if (age > 3.2) { crack = null; return; }
  if (!crackImg.complete || !crackImg.naturalWidth) return;
  const fade = age < 2.4 ? 1 : 1 - (age - 2.4) / 0.8;
  const pop = Math.min(1, age * 9);
  const size = crack.size * (0.55 + 0.45 * pop);
  fxCtx.save();
  fxCtx.globalAlpha = 1.0 * fade;
  fxCtx.translate(crack.x, crack.y);
  fxCtx.rotate(crack.rot);
  fxCtx.drawImage(crackImg, -size / 2, -size / 2, size, size);
  fxCtx.restore();
}
const crackImg = new Image();
crackImg.src = '../assets/crack.png';   // FINAL 33: real 2D crack photo
function makeCrack(x, y, cornerDir) {
  crack = { x, y, born: performance.now() / 1000, rot: Math.random() * Math.PI * 2, size: 210 + Math.random() * 70 };
}
function drawWeb(cornerDir, sway) {
  const cx = cornerDir < 0 ? 0 : W;
  const cy = 0;
  const hx = B.x, hy = H - (B.y + heightPx() * 0.55);
  fxCtx.save();
  fxCtx.strokeStyle = 'rgba(240,244,255,0.55)';
  // Corner web: radial threads + sagging spiral
  const dirX = cornerDir < 0 ? 1 : -1;
  const spokes = 11, R = 230;
  const pts = [];
  for (let i = 0; i < spokes; i++) {
    const a = (i / (spokes - 1)) * Math.PI * 0.5;
    const ex = cx + dirX * Math.cos(a) * R, ey = cy + Math.sin(a) * R;
    pts.push([ex, ey]);
    fxCtx.lineWidth = 0.7;
    fxCtx.beginPath(); fxCtx.moveTo(cx, cy); fxCtx.lineTo(ex, ey); fxCtx.stroke();
  }
  for (let ring = 1; ring <= 8; ring++) {
    const r = (ring / 8) * R;
    fxCtx.beginPath();
    for (let i = 0; i < spokes; i++) {
      const a = (i / (spokes - 1)) * Math.PI * 0.5;
      const sag = 1 - 0.1 * Math.sin((i / (spokes - 1)) * Math.PI);
      const px = cx + dirX * Math.cos(a) * r * sag, py = cy + Math.sin(a) * r * sag;
      if (i === 0) fxCtx.moveTo(px, py); else fxCtx.lineTo(px, py);
    }
    fxCtx.lineWidth = 0.6; fxCtx.stroke();
  }
  // Hanging strand with slight stretch curve
  fxCtx.lineWidth = 1.2;
  fxCtx.beginPath();
  fxCtx.moveTo(cx + dirX * 46, 0);
  fxCtx.quadraticCurveTo((cx + hx) / 2 + sway * 30, hy * 0.55, hx, hy);
  fxCtx.stroke();
  fxCtx.restore();
}

// ---------- Main update ----------
let lastT = performance.now() / 1000 - 1; // first frame renders at once
let frameAcc = 0;
let fxWasActive = false;
let fpsFrames = 0, fpsShown = 0, fpsWindowStart = performance.now() / 1000;
let debugLastWrite = 0;

let rafScheduled = false;
function scheduleFrame() {
  if (rafScheduled) return;
  rafScheduled = true;
  // FINAL 3 fix: this used to call scheduleFrame() itself instead of
  // requestAnimationFrame(update) — the inner call returned instantly
  // (rafScheduled already true), so NO frame was ever scheduled after
  // the first. Character + bubble were never drawn: pet invisible.
  requestAnimationFrame(update);
}
function update(now) {
  rafScheduled = false;
  scheduleFrame();
  try { frame(now); } catch (err) { reportError('frame', err); }
}
// FINAL 2 heartbeat: runs on setInterval, independent of rAF. If the
// frame loop stalls >2s (occlusion throttling, context loss, missed
// resume) or a lock/sleep pause sticks, recover to idle on the floor
// instead of freezing / vanishing. This is the "kabhi kabhar freeze
// ho jata hai" fix.
setInterval(() => {
  const now = performance.now() / 1000;
  if (paused && pauseExpired(pausedSince, now)) {
    console.warn('[Black Boy] pause expired - resuming');
    paused = false; pausedSince = null;
    lastFrameWall = now;
  }
  if (stallExpired(lastFrameWall, now, paused)) {
    console.warn('[Black Boy] frame stall - self-healing reset');
    lastFrameWall = now;
    try { resetToFloor('stall'); } catch { /* drag not ready yet */ }
    scheduleFrame();
  }
}, 500);
// WebGL context loss (GPU reset / sleep): restore instead of a
// permanently invisible pet.
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
  lastDragEvent = 'context-lost';
  console.warn('[Black Boy] WebGL context lost');
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  lastDragEvent = 'context-restored';
  console.warn('[Black Boy] WebGL context restored');
  resize();
  lastFrameWall = performance.now() / 1000;
  scheduleFrame();
});

const _qStand = new THREE.Quaternion();
const _qSleep = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
// Keep the chai cup upright in WORLD space whatever the forearm does:
// handle outward (-X, his right), cup body toward his centre, rim
// tilting toward his mouth as sip goes 0 -> 1. Without this the cup
// inherited the forearm roll and nobody could tell which way he was
// drinking.
const _chaiWorldQ = new THREE.Quaternion();
const _chaiParentInvQ = new THREE.Quaternion();
const _chaiOffset = new THREE.Vector3();
function orientChai(sip) {
  boy.root.updateMatrixWorld(true);
  boy.anchors.handR.getWorldQuaternion(_chaiParentInvQ).invert();
  // Desired world orientation: upright, top tilting back toward his
  // face (-Z) as he sips, slight roll so the handle stays outward.
  _chaiWorldQ.setFromEuler(_euler.set(-sip * 0.62, 0, sip * 0.10));
  chai.quaternion.copy(_chaiParentInvQ).multiply(_chaiWorldQ);
  // Cup centre offset from the grip, in character units (world axes):
  // inward (+X, toward his centre), up above the fingers, forward of
  // his chest; rising toward his lips on the sip. Converted into the
  // hand anchor's local space with the inverse parent rotation.
  _chaiOffset.set(0.15 + sip * 0.11, 0.10 + sip * 0.02, 0.10 + sip * 0.10)
    .applyQuaternion(_chaiParentInvQ);
  chai.position.copy(_chaiOffset);
}

function frame(now) {
  const dtRaw = Math.min(0.05, now / 1000 - lastT);
  lastT = now / 1000;
  frameAcc += dtRaw;
  const interval = 1 / fpsCap;
  if (frameAcc < interval) return;
  // Keep the remainder instead of discarding it — discarding caused
  // uneven frame pacing (judder) at 30fps on 60/120Hz screens.
  const dt = Math.min(0.05, frameAcc);
  frameAcc = Math.min(frameAcc - interval, interval);
  // NOTE: no document.hidden gate — a transparent always-on-top overlay
  // can report hidden/occluded while fully visible on macOS, which
  // froze the whole pet (no emotes, no drag, tray did nothing).
  // backgroundThrottling is off in main.js; `paused` (lock/sleep) is
  // the only freeze, and any tray action clears it.
  const t = now / 1000;
  lastFrameWall = t;
  if (paused) return;
  fpsFrames++;
  if (t - fpsWindowStart >= 1) { fpsShown = fpsFrames; fpsFrames = 0; fpsWindowStart = t; }

  // Watchdog: a mode that overruns its budget is force-reset so emotes
  // and actions can never stay silently dead.
  if (modeExpired(B.mode, B.modeT)) {
    // Includes drag (15s cap): a missed mouse-up can no longer trap
    // him in drag/freeze forever.
    console.warn('[Black Boy] watchdog reset from stuck mode', B.mode, B.modeT.toFixed(1));
    resetToFloor('watchdog:' + B.mode);
  }
  if (B.mode !== 'booHide' && B.mode !== 'depth' && B.scaleExtra < 0.5) B.scaleExtra = 1;
  boy.root.visible = true;

  if (B.emotionT > 0) { B.emotionT -= dt; if (B.emotionT <= 0) B.emotion = 'happy'; }

  B.modeT += dt;
  if (B.y < FLOOR) { B.y = FLOOR; if (B.vy < 0) B.vy = 0; } // never below screen
  if (G.active && G.y < FLOOR) G.y = FLOOR;
  const p = resetPose(target);
  let rotYTarget = 0, rotZTarget = 0, moving = false;

  const idleSince = t - B.lastInteract;

  switch (B.mode) {
    case 'idle': {
      p.bob = Math.sin(t * 2.1) * 0.012;                    // breathing
      p.squashY = 1 + Math.sin(t * 2.1) * 0.012;
      p.armL = Math.sin(t * 2.1) * 0.05;                    // arms hang, soft sway
      p.armR = Math.sin(t * 2.1 + 0.6) * 0.05;
      p.elbowL = 0.38 + Math.sin(t * 2.1) * 0.05;           // living elbows
      p.elbowR = 0.38 + Math.sin(t * 2.1 + 0.6) * 0.05;
      p.headRoll = Math.sin(t * 0.55) * 0.06;
      p.headYaw = Math.sin(t * 0.55) * 0.18;
      rotYTarget = Math.sin(t * 0.55) * 0.28;               // looking around
      // Ignore stages always progress: bored -> angry -> ask/girlfriend.
      const stage = ignoreStage(idleSince);
      // Girlfriend locked: ask loop locked too, no repeat nagging.
      if (stage === 'ask' && !GIRLFRIEND_LOCKED) { B.askStage = 0; setMode('ask'); break; }
      if (stage === 'angry') { setMode('angry'); break; }
      if (stage === 'bored' && B.emotion === 'happy') setEmotion('bored', 4);
      houseTimer -= dt;
      if (houseTimer <= 0) { houseTimer = 100 + Math.random() * 80; setMode('toHouse'); break; }
      snowmanTimer -= dt;
      if (snowmanTimer <= 0) { snowmanTimer = 80 + Math.random() * 70; setMode('toSnowman'); break; }
      // Lively auto emotes every ~6-11s of idle (see emotes.js).
      B.nextAuto -= dt;
      if (B.nextAuto <= 0) {
        B.nextAuto = nextAutoDelay();
        const action = pickAutoAction(Math.random(), B.lastAuto);
        B.lastAuto = action;
        const h = headScreen('boy');
        switch (action) {
          case 'flirt':
            setEmotion(flirtEmotion(B.flirtIdx++), 3.4);
            say(flirtLines[lineIdx++ % flirtLines.length], 3.2);
            burst(['💖', '✨', '🫰'], h.x, h.y + 24, 5);
            break;
          case 'laugh':
            setEmotion('laugh', 3);
            say(happyLines[lineIdx++ % happyLines.length], 2.8);
            burst(['😆', '✨', '🎵'], h.x, h.y + 24, 4);
            break;
          case 'wave': doWave(); break;
          case 'dance': doDance(); break;
          case 'table': doTable(); break;
          case 'boo': doBoo(); break;
          case 'hammer': doHammer(); break;
          case 'spider': doSpider(); break;
          case 'depth': B.corner = Math.random() < 0.5 ? 1 : -1; setMode('depth'); break;
          case 'cold': doCold(); break;
          case 'sleep': doSleep(); break;
          default: B.walkTarget = 90 + Math.random() * (W - 180); setMode('walk'); break;
        }
        break;
      }
      if (Math.random() < dt * 0.05) { B.walkTarget = 90 + Math.random() * (W - 180); setMode('walk'); }
      break;
    }
    case 'walk': {
      moving = true;
      rotYTarget = B.dir * 0.88;                            // 3/4 profile, face still partly visible
      walkPose(p, B.phase, B.gaitAmt ?? 1);
      if (walkToward(B, B.walkTarget, B.walkSpeed, dt)) setMode('idle');
      break;
    }
    case 'depth': { // walk toward/away briefly
      moving = true;
      const k = Math.sin(Math.min(1, B.modeT / 3.4) * Math.PI);
      B.scaleExtra = 1 + k * 0.35 * B.corner;
      rotYTarget = B.corner > 0 ? 0 : Math.PI;
      B.phase += dt * 6.5;
      walkPose(p, B.phase, 1);
      if (B.modeT > 3.4) { B.scaleExtra = 1; setMode('idle'); }
      break;
    }
    case 'pet': {
      p.bob = Math.abs(Math.sin(B.modeT * 9)) * 0.09;
      p.leanZ = Math.sin(B.modeT * 9) * 0.09;
      p.squashY = 1 + Math.sin(B.modeT * 18) * 0.04;
      p.raiseL = 0.42; p.raiseR = 0.42; p.armL = 0.2; p.armR = 0.2; p.elbowL = 0.95; p.elbowR = 0.95; // happy paws up
      if (B.modeT > 1.1) setMode('idle');
      break;
    }
    case 'wave': {
      const wag = wavePose(p, B.modeT, 'R');                // palm to camera, wagging
      p.headRoll = -0.08;
      p.leanZ = wag * 0.035;
      p.bob = Math.abs(Math.sin(B.modeT * 5)) * 0.05;
      if (B.modeT > 2.2) setMode('idle');
      break;
    }
    case 'dance': {
      // FINAL 36: proper dance — arms pump overhead, body shakes,
      // feet step and shake, hips roll, head bobs.
      const beat = B.modeT * 8.4;
      const s1 = Math.sin(beat), s2 = Math.sin(beat * 2);
      B.phase += dt * 10;
      p.bob = Math.abs(Math.sin(beat)) * 0.13;
      p.leanZ = s1 * 0.16;
      p.squashY = 1 + s2 * 0.055;
      p.squashX = 1 - s2 * 0.03;
      p.yaw = Math.sin(B.modeT * 4.2) * 0.35;
      p.raiseL = 0.62 + s1 * 0.42;               // hands up-down shake
      p.raiseR = 0.62 - s1 * 0.42;
      p.armL = s2 * 0.35; p.armR = -s2 * 0.35;   // arms swing front-back
      p.elbowL = 0.55 + Math.max(0, s2) * 0.5;   // elbows pump
      p.elbowR = 0.55 + Math.max(0, -s2) * 0.5;
      p.legL = s1 * 0.5;                          // feet step + shake
      p.legR = -s1 * 0.5;
      p.kneeL = 0.35 + Math.max(0, s1) * 0.65;
      p.kneeR = 0.35 + Math.max(0, -s1) * 0.65;
      p.hipRoll = s1 * 0.12;
      p.hipYaw = Math.sin(beat) * 0.18;
      p.headRoll = Math.sin(beat * 0.5) * 0.14;
      p.headPitch = Math.abs(Math.sin(beat)) * 0.12;
      rotYTarget = Math.sin(B.modeT * 4.2) * 0.95;
      if (Math.random() < dt * 3.5) { const h = headScreen('boy'); spawnEmote('🎵', h.x, h.y + 20); }
      if (B.modeT > 5) setMode('idle');
      break;
    }
    case 'toHouse': {
      moving = true; rotYTarget = B.dir * 0.88; walkPose(p, B.phase, B.gaitAmt ?? 1);
      if (walkToward(B, 318, 115, dt)) { setMode('blowSmoke'); say('Hehe... phooo 💨', 2.2); }
      break;
    }
    case 'blowSmoke': {
      rotYTarget = -0.7;                       // facing the house chimney
      p.kneeL = 0.55; p.kneeR = 0.55;          // halke knees bend
      p.legL = -0.35; p.legR = -0.35;
      p.spineLean = 0.28; p.headPitch = -0.25; // leaning in, blowing up
      p.raiseR = 0.3; p.raiseL = 0.3;
      if (Math.random() < dt * 22) puffBreath(B.x - 14, snowTopY(B.x) + 92, -1, true);
      if (B.modeT > 0.7) smokeOn = false;      // smoke bujh gaya!
      if (B.modeT > 1.6) { setMode('runHide'); say('Bhago bhago! 😂', 2); setEmotion('happy', 4); }
      break;
    }
    case 'runHide': {
      moving = true; rotYTarget = B.dir * 0.95;
      walkPose(p, B.phase, 1.5);
      if (walkToward(B, W - 96, 270, dt)) setMode('hideWait');   // ped ke peeche
      break;
    }
    case 'hideWait': {
      B.y += ((FLOOR - 36 * sizeMul) - B.y) * Math.min(1, dt * 8);  // ghutne snow par
      p.kneeL = 1.85; p.kneeR = 1.85; p.legL = -1.25; p.legR = -1.25;
      p.sit = 0.95;
      p.bob = 0; p.squashY = 1; p.leanX = 0;
      p.spineLean = 0.45; rotYTarget = -0.6;
      if (B.modeT > 0.6 && !aunty.visible) {
        aunty.visible = true;
        aunty.position.set(252, 3, 12);        // gate se bahar, front me
        say('Kisne kiya ye?! 😡🔥', 3.2, 'aunty');
      }
      if (B.modeT > 5.2) {
        aunty.visible = false;                 // aunty wapas andar
        smokeOn = true;
        say('Bach gaya! 😎', 2.4);
        setMode('idle');
      }
      break;
    }
    case 'toSnowman': {
      moving = true; rotYTarget = B.dir * 0.88; walkPose(p, B.phase, B.gaitAmt ?? 1);
      if (walkToward(B, W - 262, 120, dt)) { setMode('snowmanFix'); say('Snowman ko theek kar dun ⛄', 2.6); }
      break;
    }
    case 'snowmanFix': {
      rotYTarget = 0.7;                       // facing the snowman
      const pat = Math.sin(B.modeT * 7);
      p.raiseR = 0.55 + pat * 0.22; p.elbowR = 0.5;   // patting snow on
      p.raiseL = 0.4 - pat * 0.18; p.elbowL = 0.6;
      p.bob = Math.abs(pat) * 0.04;
      p.spineLean = 0.12;
      if (Math.random() < dt * 2.2) puffSnow(W - 222, snowTopY(W - 222) + 14);
      if (B.modeT > 4.2) { say('Ho gaya, kitna sundar hai ⛄✨', 2.6); setEmotion('happy', 2.6); setMode('idle'); }
      break;
    }
    case 'toTable': {
      moving = true; rotYTarget = B.dir * 0.88; walkPose(p, B.phase, B.gaitAmt ?? 1);
      if (walkToward(B, B.tableX, 95, dt)) {
        table.visible = true; chai.visible = true;
        table.position.set(B.tableX + 36, FLOOR, -30);   // MacBook visible beside him
        const s = unitPx(); table.scale.set(s, s, s);
        setMode('tableSit'); setEmotion('happy', 6);
        say('Chai piyoge? ☕', 3.4);
      }
      break;
    }
    case 'tableSit': {
      B.y += ((FLOOR + 34 * sizeMul) - B.y) * Math.min(1, dt * 7); // hips ON table edge, legs dangle
      p.sit = 0.95;                                         // thighs forward off the edge
      // Shins dangle freely and swing alternating (pair latka kar hilaye):
      // knee total ~1.32 keeps shins hanging down; swing around that.
      p.kneeL = 0.20 + Math.sin(B.modeT * 3.0) * 0.18;
      p.kneeR = 0.20 - Math.sin(B.modeT * 3.0) * 0.18;
      p.leanX = -0.06;                                      // relaxed lean back
      p.spineLean = -0.05;
      p.squashY = 0.98;
      p.bob = Math.sin(B.modeT * 2) * 0.015;
      // Chai (FINAL 4): cup gripped by the handle in his right hand,
      // held upright; on the sip the arm lifts it to his mouth, the
      // rim reaches his lips, the cup tilts TOWARD his mouth and his
      // head dips to meet it — drinking direction is unmistakable.
      // His chibi arms are short, so the cup rides above the grip and
      // the head comes down to the rim. orientChai() below keeps the
      // cup upright in world space (handle outward) at all times.
      const sipRaw = Math.max(0, Math.sin(B.modeT * 0.85)) ** 3;
      const sip = sipRaw * sipRaw * (3 - 2 * sipRaw);
      p.raiseR = 0.20 - sip * 0.08;
      p.armR = 0.30 + sip * 0.45;
      p.elbowR = 1.05 + sip * 0.70;
      p.raiseL = 0.20 - sip * 0.08;              // both hands cradle the cup
      p.armL = 0.30 + sip * 0.45;
      p.elbowL = 1.05 + sip * 0.70;
      p.headPitch = sip * 0.50;              // head dips to the rim
      p.spineLean = -0.05 + sip * 0.33;      // leans in to drink
      B.chaiSip = sip;
      if (sip > 0.92 && B.emotion !== 'laugh') setEmotion('laugh', 1.2);
      for (let i = 0; i < chai.userData.steam.length; i++) {
        const puff = chai.userData.steam[i];
        puff.position.y = 0.15 + ((B.modeT * 0.25 + i * 0.33) % 1) * 0.24;
        puff.position.x = Math.sin(B.modeT * 2.2 + i * 2.1) * 0.03;
        puff.material.opacity = 0.45 * (1 - ((B.modeT * 0.25 + i * 0.33) % 1));
      }
      if (B.modeT > 9) { table.visible = false; chai.visible = false; setMode('hopDown'); B.vy = 60; }
      break;
    }
    case 'hopDown':
    case 'fall': {
      B.vy -= 1500 * dt;
      B.y += B.vy * dt;
      p.squashY = 1.08; p.squashX = 0.96;
      p.leanZ = Math.sin(t * 10) * 0.06;
      p.raiseL = 0.8; p.raiseR = 0.8; p.elbowL = 0.4; p.elbowR = 0.4; // arms flail up
      p.legL = Math.sin(t * 13) * 0.32; p.legR = -Math.sin(t * 13) * 0.32; // gentle kick
      p.kneeL = 0.35 + Math.max(0, Math.cos(t * 13)) * 0.4;
      p.kneeR = 0.35 + Math.max(0, -Math.cos(t * 13)) * 0.4;
      if (B.y <= FLOOR) {
        B.y = FLOOR; B.vy = 0;
        if (B.mode === 'fall') { puffSnow(B.x, snowTopY(B.x), true); setMode('sitDizzy'); setEmotion('dizzy', 1.6); say('Ouch! 😵', 1.6); const h = headScreen('boy'); burst(['⭐', '✨'], h.x, h.y + 26, 5); }
        else setMode('idle');
      }
      break;
    }
    case 'sitDizzy': {
      p.sit = 0.62; p.drop = 0.3;                           // landed sitting, knees low
      p.squashY = 0.95; p.squashX = 1.04;
      p.leanX = -0.12;                                      // tilted back
      p.raiseL = 0.35; p.raiseR = 0.35; p.elbowL = 0.4; p.elbowR = 0.4;
      p.headRoll = Math.sin(B.modeT * 6) * 0.18;
      p.leanZ = Math.sin(B.modeT * 6) * 0.08;               // dizzy wobble
      if (B.modeT > 1.5) setMode('standUp');
      break;
    }
    case 'standUp': {
      const k = Math.min(1, B.modeT / 0.75);
      p.sit = 0.62 * (1 - k); p.drop = 0.3 * (1 - k);       // pushes up from sitting
      p.squashY = 0.95 + 0.05 * k + Math.sin(k * Math.PI) * 0.04;
      p.squashX = 1.04 - 0.04 * k;
      p.leanX = -0.12 * (1 - k);
      p.spineLean = 0.18 * Math.sin(k * Math.PI);
      p.bob = Math.sin(k * Math.PI) * 0.05;
      if (k >= 1) { setEmotion('happy', 2); setMode('idle'); }
      break;
    }
    case 'drag': {
      p.leanZ = Math.sin(t * 13) * 0.1;                     // wiggle while held
      p.yaw = Math.sin(t * 7) * 0.2;
      p.squashY = 1.05 + Math.sin(t * 11) * 0.03;
      p.bob = Math.sin(t * 13) * 0.02;
      p.raiseL = 0.6; p.raiseR = 0.6;                     // arms up, surprised
      p.elbowL = 0.45 + Math.sin(t * 11) * 0.25;
      p.elbowR = 0.45 - Math.sin(t * 11) * 0.25;
      p.legL = Math.sin(t * 13) * 0.4; p.legR = -Math.sin(t * 13) * 0.4; // gentle kick
      p.kneeL = 0.35 + Math.max(0, Math.cos(t * 13)) * 0.45;
      p.kneeR = 0.35 + Math.max(0, -Math.cos(t * 13)) * 0.45;
      rotZTarget = Math.sin(t * 5) * 0.1;
      break;
    }
    case 'booRun': {
      moving = true; rotYTarget = B.dir * 0.88;
      B.phase += dt * 13; walkPose(p, B.phase, 1.15);
      B.x += B.dir * 340 * dt;
      B.scaleExtra = Math.max(0.15, 1 - B.modeT * 1.5);
      if (B.x < 30 || B.x > W - 30 || B.modeT > 1.1) { setMode('booHide'); B.x = B.dir > 0 ? 70 : W - 70; B.dir *= -1; }
      break;
    }
    case 'booHide': {
      B.scaleExtra = 0.01;
      if (B.modeT > 0.9) { setMode('booReturn'); say('BOO! 👻', 2); setEmotion('laugh', 2.4); }
      break;
    }
    case 'booReturn': {
      B.scaleExtra = Math.min(1, B.modeT * 3.2);
      p.raiseL = 0.85; p.raiseR = 0.85; p.elbowL = 0.4; p.elbowR = 0.4; // BOO arms, palms out!
      p.twistL = -1.2; p.twistR = 1.2;
      p.bob = Math.abs(Math.sin(B.modeT * 10)) * 0.12;
      p.squashY = 1 + Math.sin(B.modeT * 20) * 0.05;
      p.leanZ = Math.sin(B.modeT * 10) * 0.1;
      if (B.modeT > 1.3) { B.scaleExtra = 1; setMode('idle'); }
      break;
    }
    case 'bored': {
      p.bob = Math.sin(t * 1.4) * 0.008;
      rotYTarget = Math.sin(t * 0.4) * 0.45;
      if (B.modeT > 4) setMode('idle');
      break;
    }
    case 'angry': {
      setEmotion('angry', 1);
      p.bob = Math.abs(Math.sin(B.modeT * 11)) * 0.05;      // stomp hops
      p.squashY = 1 - Math.abs(Math.cos(B.modeT * 11)) * 0.06;
      p.leanZ = Math.sin(B.modeT * 22) * 0.03;              // angry shake
      p.legL = Math.max(0, Math.sin(B.modeT * 11)) * 0.75;  // stomping feet
      p.legR = Math.max(0, -Math.sin(B.modeT * 11)) * 0.75;
      p.kneeL = 0.25 + Math.max(0, Math.sin(B.modeT * 11)) * 0.7;
      p.kneeR = 0.25 + Math.max(0, -Math.sin(B.modeT * 11)) * 0.7;
      p.elbowL = 1.05; p.elbowR = 1.05; p.raiseL = 0.18; p.raiseR = 0.18; // fists
      if (B.modeT < 0.1) say('Mujhse baat karo! 💢', 3.4);
      if (Math.random() < dt * 2.2) { const h = headScreen('boy'); spawnEmote('💢', h.x, h.y + 24); }
      if (B.modeT > 3.6) { B.lastInteract = t - 71; setMode('idle'); } // next idle tick -> ask stage
      break;
    }
    case 'toBed': {
      // Bed pops in at the nearer corner; he walks over to it.
      moving = true; rotYTarget = B.dir * 0.88; walkPose(p, B.phase, B.gaitAmt ?? 1);
      p.headPitch = 0.16;                                   // sleepy trudge
      if (walkToward(B, B.sleepPlan.standX, 105, dt)) {
        B.climbFromX = B.x; B.climbFromY = B.y;
        setMode('climbBed');
        say('Sone ja raha hoon 💤', 2);
      }
      break;
    }
    case 'climbBed': {
      // Hop up and rotate onto his side, back to the camera.
      B.scaleExtra += (0.55 - B.scaleExtra) * Math.min(1, dt * 3);
      const k = Math.min(1, B.modeT / CLIMB_DUR);
      const e = k * k * (3 - 2 * k);
      B.lieK = e;
      B.x = B.climbFromX + (B.sleepPlan.feetX - B.climbFromX) * e;
      B.y = B.climbFromY + (B.sleepPlan.lieY - B.climbFromY) * e
          + Math.sin(e * Math.PI) * 26 * sizeMul;           // little hop arc
      Object.assign(p, SLEEP_POSE);
      if (k >= 1) { setMode('sleepBed'); setEmotion('sleepy', 9999); }
      break;
    }
    case 'sleepBed': {
      // Lying on his side under the blanket, back to camera, breathing.
      B.lieK = 1;
      B.scaleExtra += (0.55 - B.scaleExtra) * Math.min(1, dt * 3);
      B.x = B.sleepPlan.feetX;
      B.y = B.sleepPlan.lieY + Math.sin(t * 1.35) * 1.6 * sizeMul; // breathing bob
      Object.assign(p, SLEEP_POSE);
      p.squashY = 1 + Math.sin(t * 1.35) * 0.018;           // chest rises/falls
      if (Math.random() < dt * 0.5) { const h = headScreen('boy'); spawnEmote('💤', h.x, h.y + 18); }
      // FINAL 5: no auto-wake — he sleeps until clicked. Occasional
      // sleepy shift/roll so he still feels alive.
      p.leanZ = Math.sin(t * 0.35) * 0.03;
      if (Math.random() < dt * 0.02) say('💤', 1.6);
      break;
    }
    case 'wakeBed': {
      // Sit up on the bed edge, big stretch + yawn, then hop down.
      B.scaleExtra += (1 - B.scaleExtra) * Math.min(1, dt * 2.5);
      const k = Math.min(1, B.modeT / WAKE_DUR);
      const sitK = Math.min(1, B.modeT / 0.85);
      const e = sitK * sitK * (3 - 2 * sitK);
      B.lieK = 1 - e;
      B.x = B.sleepPlan.feetX + (B.sleepPlan.sitX - B.sleepPlan.feetX) * e;
      B.y = B.sleepPlan.lieY + (B.sleepPlan.sitY - B.sleepPlan.lieY) * e;
      if (sitK < 1) {
        Object.assign(p, SLEEP_POSE);
        p.sit = 0.95 * e;
      } else {
        Object.assign(p, STRETCH_POSE);                     // arms overhead
        const stretch = Math.sin(Math.min(1, (B.modeT - 0.85) / 1.3) * Math.PI);
        p.raiseL = 0.35 + stretch * 0.6;
        p.raiseR = 0.35 + stretch * 0.6;
        p.headPitch = -0.22 * stretch;                      // yawn, head back
        p.squashY = 1 + stretch * 0.05;
        if (B.modeT > 1.0 && B.modeT < 1.1) say('Aaaah... subah ho gayi 🥱☀️', 2.4);
      }
      rotYTarget = 0;
      if (k >= 1) {
        B.lieK = 0;
        setMode('hopDown'); B.vy = 40;
        setEmotion('happy', 3);
        interact();
      }
      break;
    }
    case 'cold': {
      // Winter shiver: arms crossed rubbing, snowfall around him,
      // warm breath puffs. Snowfall points update below.
      Object.assign(p, coldPose(B.modeT));
      if (Math.random() < dt * 5) puffBreath(B.x + B.dir * 10, snowTopY(B.x) + 96, B.dir, false);
      rotYTarget = Math.sin(B.modeT * 1.4) * 0.22;
      if (Math.random() < dt * 0.8) { const h = headScreen('boy'); spawnEmote('💨', h.x + 16, h.y + 34, 12); }
      if (B.modeT > COLD_DUR) setMode('idle');
      break;
    }
    case 'toHammer': {
      moving = true; rotYTarget = B.dir * 0.88; walkPose(p, B.phase, (B.gaitAmt ?? 1) * 1.05);
      const tx = B.corner < 0 ? 74 : W - 74;
      if (walkToward(B, tx, 230, dt)) { setMode('hammer'); hammer.visible = true; B.bonked = 0; setEmotion('smug', 5); say('Kone me masti! 🔨😆', 2.6); }
      break;
    }
    case 'hammer': {
      // Sits in the corner, tilted toward it, bonking (FINAL 33:
      // no more upside-down flip — Harsh wants him seated).
      rotZTarget = B.corner * 0.18;
      rotYTarget = B.corner * 0.95;          // face the corner / cracks
      B.y = FLOOR - 14 * sizeMul;            // down on his knees
      const swing = Math.sin(B.modeT * 6.2);
      hammer.rotation.z = B.corner * (0.3 + swing * 0.5);
      p.raiseR = 0.72 + swing * 0.24;                       // hammer arm swings overhead
      p.elbowR = 0.45 + Math.max(0, -swing) * 0.55;
      p.raiseL = 0.4; p.elbowL = 0.6;
      p.legL = 0.15; p.kneeL = 1.9; p.legR = -0.1; p.kneeR = 1.9;  // kneeling
      p.leanZ = Math.sin(B.modeT * 9) * 0.06;
      p.squashY = 1 + swing * 0.04;
      const bonkCycle = Math.floor(B.modeT * 6.2 / (Math.PI * 2));
      if (swing > 0.96 && bonkCycle !== B.bonked) {
        B.bonked = bonkCycle;
        makeCrack(B.corner < 0 ? 14 : W - 14, H - FLOOR - 34, B.corner);
        say(Math.random() < 0.5 ? 'THAK! 🔨' : 'CRACK! 😏', 1.1);
      }
      if (B.modeT > 4.6) { hammer.visible = false; hammer.rotation.z = 0; B.y = FLOOR; setMode('standUp'); say('Maine kuch nahi kiya 😇', 2.4); setEmotion('shy', 2.4); }
      break;
    }
    case 'toSpider': {
      moving = true; rotYTarget = B.dir * 0.88; walkPose(p, B.phase, (B.gaitAmt ?? 1) * 1.05);
      const tx = B.corner < 0 ? 92 : W - 92;
      if (walkToward(B, tx, 240, dt)) { setMode('spiderClimb'); mask.visible = true; }
      break;
    }
    case 'spiderClimb': {
      const targetY = H - heightPx() * 0.72 - 30;   // FINAL 30: near the top
      B.y += (targetY - B.y) * Math.min(1, dt * 2.6);
      rotZTarget = Math.PI;
      p.squashY = 1.05;
      p.raiseL = 0.55; p.raiseR = 0.55; p.elbowL = 0.3; p.elbowR = 0.3; // hero arms spread
      p.legL = 0.25; p.legR = -0.25; p.kneeL = 0.55; p.kneeR = 0.55;
      p.leanZ = Math.sin(B.modeT * 5) * 0.05;
      if (Math.abs(targetY - B.y) < 8) { setMode('spiderHang'); say('Main hoon tumhara hero 🕷️', 3); setEmotion('smug', 5); }
      break;
    }
    case 'spiderHang': {
      rotZTarget = Math.PI + Math.sin(B.modeT * 1.7) * 0.13;  // pendulum sway
      B.x += Math.sin(B.modeT * 1.7) * 14 * dt;
      p.raiseL = 0.55 + Math.sin(B.modeT * 3) * 0.08;       // arms spread, hero pose
      p.raiseR = 0.55 - Math.sin(B.modeT * 3) * 0.08;
      p.elbowL = 0.3; p.elbowR = 0.3;
      p.legL = 0.25; p.legR = -0.25; p.kneeL = 0.55; p.kneeR = 0.55;
      p.leanZ = Math.sin(B.modeT * 3) * 0.05;
      p.squashY = 1 + Math.sin(B.modeT * 3.4) * 0.03;
      if (B.modeT > 2.6 && B.modeT < 2.7) say('Upar se sab dikhta hai 👀', 2.6);
      if (B.modeT > 5.4) { setMode('spiderDrop'); B.vy = 0; }
      break;
    }
    case 'spiderDrop': {
      B.vy -= 1500 * dt; B.y += B.vy * dt;
      rotZTarget = 0;
      p.squashY = 1.1; p.squashX = 0.95;
      p.raiseL = 0.8; p.raiseR = 0.8; p.elbowL = 0.4; p.elbowR = 0.4;
      p.legL = Math.sin(t * 11) * 0.5; p.legR = -Math.sin(t * 11) * 0.5;
      p.kneeL = 0.6; p.kneeR = 0.6;
      p.leanZ = Math.sin(t * 9) * 0.07;
      if (B.y <= FLOOR) { B.y = FLOOR; mask.visible = false; setMode('standUp'); say('Ta-da! 🕷️✨', 2.2); setEmotion('laugh', 2.2); }
      break;
    }
    case 'ask': {
      p.bob = Math.abs(Math.sin(B.modeT * 6)) * 0.07;
      const wag = wavePose(p, B.modeT, 'R');                // waving for attention, palm out
      p.leanZ = wag * 0.04;
      const lines = ['Heyy, mujhse baat karo na 🥺', 'Please please, ek click hi kar do 💖', 'Last chance... warna main apni girlfriend le aaunga 😏'];
      const stage = Math.min(2, Math.floor(B.modeT / 2.8));
      if (stage !== B.askStage) { B.askStage = stage; say(lines[stage], 2.7); setEmotion(stage === 2 ? 'smug' : 'sad', 2.8); }
      if (B.modeT < 0.1) { say(lines[0], 2.7); setEmotion('sad', 2.8); }
      if (B.modeT > 8.6) {
        if (GIRLFRIEND_LOCKED) { setMode('idle'); say('Theek hai, main akela hi khel lunga 😌', 2.6); }
        else { setMode('fetchGirl'); B.dir = B.x < W / 2 ? -1 : 1; }
      }
      break;
    }
    case 'fetchGirl': {
      moving = true; rotYTarget = B.dir * 0.88;
      B.phase += dt * 12; walkPose(p, B.phase, 1.1);
      B.x += B.dir * 320 * dt;
      if (B.x < 40 || B.x > W - 40) {
        // FINAL 2: side assignment follows the fetch edge, so they
        // return in the same left/right order they spawn in and never
        // cross through each other (see couple.js).
        B.couple = couplePlan(B.dir);
        const plan = B.couple;
        G.active = true; girl.root.visible = true; girlShadow.visible = true;
        G.x = B.x - plan.exitDir * COUPLE_HALF_SPACING_PX * 2 * sizeMul;
        G.y = FLOOR; G.dir = plan.walkDir; G.phase = B.phase; G.amt = 0;
        B.dir = plan.walkDir; B.amt = 0;
        girl.root.rotation.y = plan.walkDir * 0.55;
        setMode('coupleWalk');
        say('Dekha, meri girlfriend aa gayi 😎💖', 3.4);
        setEmotion('love', 6); G.emotion = 'shy';
      }
      break;
    }
    case 'coupleWalk': {
      moving = true;
      const plan = B.couple;
      const arrivedB = walkToward(B, W * 0.5 + plan.boyOffsetPx * sizeMul, 74, dt);
      const arrivedG = walkToward(G, W * 0.5 + plan.girlOffsetPx * sizeMul, 74, dt);
      rotYTarget = plan.walkDir * 0.55;                     // both face the walk direction
      walkPose(p, B.phase, (B.gaitAmt ?? 1) * 0.85);
      handHold(p, plan.boyInner);                           // inner arm down-out, holding her hand
      p.leanZ += plan.boySide * -0.05;                      // leaning in toward her
      if (Math.random() < dt * 2.4) { const h = headScreen('boy'); spawnEmote('💖', h.x + 40, h.y + 40); }
      if (arrivedB && arrivedG && B.modeT > 1.4) { setMode('coupleStand'); say('Hi! 👋💕', 2.6, 'girl'); G.emotion = 'love'; }
      break;
    }
    case 'coupleStand': {
      const plan = B.couple;
      rotYTarget = plan.boyFaceY;                           // facing her, whichever side she is on
      handHold(p, plan.boyInner, 0.27);                     // still holding her hand
      p.headRoll = plan.boySide * 0.1;                      // gazing at her
      p.leanZ = plan.boySide * -0.04;
      p.bob = Math.sin(t * 2.4) * 0.014;
      if (Math.random() < dt * 2) { const h = headScreen('girl'); spawnEmote('💕', h.x, h.y + 30); }
      if (B.modeT > 3.6) {
        setMode('propose');
        // Rose in the INNER hand (toward her), not always the right.
        (plan.boyInner === 'L' ? boy.anchors.handL : boy.anchors.handR).add(rose);
        rose.position.set(0, 0, 0);
        rose.visible = true; rose.scale.setScalar(1.95); // FINAL 83 bigger, readable rose rose.rotation.set(-0.35, 0, 0.25);
      }
      break;
    }
    case 'propose': {
      const plan = B.couple;
      rotYTarget = plan.boyFaceY * 1.3;
      // Solved kneel (couple.js): back knee ON ground, front foot flat.
      Object.assign(p, PROPOSE_POSE);
      roseArm(p, plan.boyInner, plan.boyOuter);             // rose offered toward her
      p.leanZ = plan.boySide * -0.03;
      if (B.modeT < 0.1) { say('Will you be mine forever? 🌹💍', 3.6); setEmotion('love', 5); G.emotion = 'surprised'; }
      if (B.modeT > 2.2 && G.emotion !== 'love') { G.emotion = 'love'; say('Yes! 💖🌹', 2.6, 'girl'); const h = headScreen('girl'); burst(['💖', '❤️', '✨', '🌹'], h.x, h.y + 30, 9); }
      if (B.modeT > 4.4) { rose.visible = false; setMode('hugSpin'); }
      break;
    }
    case 'hugSpin': {
      // FINAL 2: gentle hug sway facing each other — no more spinning
      // front-to-back (was facing +/-1.4 rad).
      const plan = B.couple;
      rotYTarget = plan.boyFaceY + hugSway(B.modeT);
      p.raiseL = 0.32; p.raiseR = 0.32; p.elbowL = 1.0; p.elbowR = 1.0; // hug arms around
      p.armL = 0.55; p.armR = 0.55;
      p.bob = Math.abs(Math.sin(B.modeT * 4.4)) * 0.05;
      p.leanZ = Math.sin(B.modeT * 4.4) * 0.05;
      p.squashY = 1 + Math.sin(B.modeT * 8.8) * 0.02;
      B.x += ((W * 0.5 + plan.boySide * 34 * sizeMul) - B.x) * Math.min(1, dt * 3);
      if (Math.random() < dt * 4) { const h = headScreen('boy'); spawnEmote('💖', h.x + 30, h.y + 36); }
      if (B.modeT > 3) setMode('girlLeave');
      break;
    }
    case 'girlLeave': {
      const plan = B.couple;
      rotYTarget = plan.boyFaceY;
      const wag = wavePose(p, B.modeT, plan.boyInner);      // waving her off, palm out
      p.leanZ = wag * 0.035;
      if (B.modeT < 0.1) say('Bye bye! 👋💕', 2.4, 'girl');
      if (B.modeT > 4.5 || G.x < -80 || G.x > W + 80) {
        G.active = false; girl.root.visible = false; girlShadow.visible = false;
        B.lastInteract = t; setMode('idle');
      }
      break;
    }
    default: break;
  }

  // Girl pose
  if (G.active) {
    const gp = resetPose(targetGirl);
    const plan = B.couple;
    if (B.mode === 'coupleWalk') {
      walkPose(gp, G.phase * 1.25, (G.gaitAmt ?? 1) * 0.95, 'girl'); // quicker small steps
      gp.headRoll = Math.sin(G.phase * 1.25) * 0.06;      // cute head sway
      handHold(gp, plan.girlInner);                         // inner arm down-out, holding his hand
      gp.leanZ += plan.girlSide * -0.05;
    }
    else if (B.mode === 'coupleStand') {
      handHold(gp, plan.girlInner, 0.27);
      gp.headRoll = plan.girlSide * 0.1;
      gp.leanZ = plan.girlSide * -0.04; gp.bob = Math.sin(t * 2.6) * 0.014;
    }
    else if (B.mode === 'propose') {
      gp.raiseL = 0.62; gp.raiseR = 0.62; gp.elbowL = 0.55; gp.elbowR = 0.55; // hands to heart
      gp.bob = Math.abs(Math.sin(B.modeT * 7)) * 0.06;       // excited hops
      gp.leanZ = Math.sin(B.modeT * 7) * 0.06;
      gp.squashY = 1 + Math.sin(B.modeT * 14) * 0.04;
    } else if (B.mode === 'hugSpin') {
      gp.raiseL = 0.32; gp.raiseR = 0.32; gp.elbowL = 1.0; gp.elbowR = 1.0;
      gp.armL = 0.55; gp.armR = 0.55;
      gp.leanZ = -Math.sin(B.modeT * 4.4) * 0.05;
      gp.bob = Math.abs(Math.sin(B.modeT * 4.4)) * 0.05;
      gp.squashY = 1 + Math.sin(B.modeT * 8.8) * 0.02;
      G.x += ((W * 0.5 + plan.girlSide * 34 * sizeMul) - G.x) * Math.min(1, dt * 3);
      girl.root.rotation.y = plan.girlFaceY - hugSway(B.modeT);
    } else if (B.mode === 'girlLeave') {
      G.dir = plan.girlSide;                                // leaves by her own side, no crossing
      walkPose(gp, G.phase, (G.gaitAmt ?? 1) * 0.95, 'girl');
      wavePose(gp, B.modeT, plan.girlInner);                // waving bye, palm out
      walkToward(G, plan.girlSide > 0 ? W + 90 : -90, 130, dt);
      girl.root.rotation.y = plan.girlSide * 0.8;
    }
    if (B.mode === 'coupleStand' || B.mode === 'propose') emotionPose(gp, G.emotion, t);
    blendPose(poseGirl, gp, dt, moving ? 20 : 14);
    applyPose(girl, poseGirl);
    const gs = unitPx();
    girl.root.scale.set(gs * 0.94, gs, gs * 0.93);          // FINAL 2: slimmer silhouette
    girl.root.position.set(G.x, G.y, 0);
    if (B.mode !== 'hugSpin' && B.mode !== 'girlLeave') girl.root.rotation.y += ((B.mode === 'coupleWalk' ? plan.walkDir * 0.55 : plan.girlFaceY) - girl.root.rotation.y) * Math.min(1, dt * 8);
    girlShadow.position.set(G.x, FLOOR - 4, -30);
    girlShadow.scale.set(heightPx() * 0.78, heightPx() * 0.78, 1);
  }

  // Blend + apply boy pose; smooth facing/tilt
  if (['idle', 'walk', 'depth', 'pet', 'bored', 'angry', 'booReturn', 'fetchGirl', 'booRun'].includes(B.mode)) {
    if (B.mode !== 'hideWait') emotionPose(p, B.emotion, t);   // chhupte time bilkul stable
  }
  blendPose(poseBoy, p, dt, moving ? 22 : 15);
  applyPose(boy, poseBoy);
  boy.updateFace(dt, isSleepMode(B.mode) ? 'sleepy' : B.emotion);
  if (B.mode === 'tableSit' && chai.visible) orientChai(B.chaiSip || 0);
  if (G.active) girl.updateFace(dt, G.emotion);
  B.rotY += (rotYTarget - B.rotY) * Math.min(1, dt * 7);
  B.rotZ += (rotZTarget - B.rotZ) * Math.min(1, dt * 6);
  if (!isSleepMode(B.mode) && B.lieK > 0) B.lieK = Math.max(0, B.lieK - dt * 3);
  // Root orientation: standing facing, slerped to lying on his side
  // with his back to the camera while sleeping (see sleep.js).
  _qStand.setFromEuler(_euler.set(0, B.rotY, B.rotZ));
  if (B.lieK > 0 && B.sleepPlan) {
    const a = sleepAngles(B.sleepPlan.side);
    _qSleep.setFromAxisAngle(_axisY, a.y)
      .multiply(_qTmp.setFromAxisAngle(_axisZ, a.z));
    boy.root.quaternion.slerpQuaternions(_qStand, _qSleep, B.lieK);
  } else {
    boy.root.quaternion.copy(_qStand);
  }
  const s = unitPx() * B.scaleExtra;
  boy.root.scale.setScalar(s);
  const groundY = B.y <= FLOOR + 2 ? B.y + (snowTopY(B.x) - 3 - FLOOR) : B.y;
  boy.root.position.set(B.x, groundY, 0);
  const airH = Math.max(0, B.y - FLOOR);
  const lying = B.mode === 'sleepBed' && B.sleepPlan;
  boyShadow.position.set(lying ? B.sleepPlan.bedCx : B.x, FLOOR - 4, -30);
  const shScale = heightPx() * 0.62 * B.scaleExtra * Math.max(0.35, 1 - airH / 900);
  boyShadow.scale.set(shScale * (lying ? 2.6 : 1), shScale, 1);
  boyShadow.material.opacity = Math.max(0.25, 1 - airH / 700);

  // Bed pop-in / shrink-away animation + placement (mirrored by side).
  const bedTarget = isSleepMode(B.mode) ? 1 : 0;
  B.bedScale += (bedTarget - B.bedScale) * Math.min(1, dt * 6);
  if (B.sleepPlan && B.bedScale > 0.02) {
    bed.visible = true;
    const bs = unitPx() * 0.55 * Math.min(1, B.bedScale * 1.15);
    bed.scale.set(bs * -B.sleepPlan.side, bs, bs);
    bed.position.set(B.sleepPlan.bedCx, B.sleepPlan.bedY, -12);
  } else {
    bed.visible = false;
    if (!isSleepMode(B.mode)) B.sleepPlan = null;
  }
  // Santa flyby (FINAL 10): tiny sleigh crosses high on screen every
  // ~25-45s, ONLY while the boy sleeps in bed. Never disturbs work.
  if (santa) {
    if (!santaState && B.mode === 'sleepBed') {
      santaTimer -= dt;
      if (santaTimer <= 0) {
        santaDir = -santaDir; santaCount++;
        const dir = santaDir;
        santaState = { dir, x: dir > 0 ? -140 : W + 140,
          y: H * (0.72 + Math.random() * 0.16), t: 0, land: santaCount % 2 === 0 };
        santa.visible = true;
        console.log('[Black Boy] Santa flyby started');
      }
    }
    if (santaState) {
      santaState.t += dt;
      const progNow = Math.max(0, Math.min(1, santaState.dir > 0
        ? (santaState.x + 140) / (W + 280) : (W + 140 - santaState.x) / (W + 280)));
      const landed = santaState.land && progNow > 0.46 && progNow < 0.54;
      if (landed) santaState.wait = (santaState.wait || 0) + dt;
      if (!landed || santaState.wait > 2.6) santaState.x += santaState.dir * 105 * dt;
      const sc = 58;                                     // tiny 3D team
      santa.scale.set(sc * santaState.dir, sc, sc);
      // Gentle mountain-curve path: smooth up-down, no flip (FINAL 13)
      const tt = santaState.t;
      const prog = Math.max(0, Math.min(1, santaState.dir > 0
        ? (santaState.x + 140) / (W + 280) : (W + 140 - santaState.x) / (W + 280)));
      let flyY = santaState.land
        ? 150 + Math.sin(tt * 0.7) * 26          // landing wali flight neechi hi udegi
        : santaState.y + Math.sin(tt * 0.7) * 70 + Math.sin(prog * Math.PI) * 60;
      if (santaState.land) {
        const dip = Math.exp(-((prog - 0.5) ** 2) / 0.03);   // snow par land, phir takeoff
        flyY = flyY * (1 - dip) + 20 * dip;   // pair poori tarah zameen par
        if (dip > 0.7 && Math.random() < dt * 16)
          puffSnow(santaState.x - santaState.dir * 80, snowTopY(santaState.x));   // peeche se chhoti snowballs
        // Jet-ski spray: takeoff par peeche barf ka fawwara
        const takingOff = santaState.wait > 2.6 && flyY < 72;   // sirf zameen chhute hue
        if (takingOff) {
          for (let i = 0; i < 3; i++) {
            const p = puffs[puffIdx++ % puffs.length];
            p.mesh.position.set(santaState.x - santaState.dir * (55 + Math.random() * 25),
              snowTopY(santaState.x) + 3, 8);
            p.vx = -santaState.dir * (90 + Math.random() * 110);
            p.vy = 55 + Math.random() * 95;
            p.life = 0.5 + Math.random() * 0.4;
            p.mesh.scale.setScalar(0.35 + Math.random() * 0.45);
            p.mesh.visible = true;
          }
        }
      }
      santa.position.set(santaState.x, flyY, 20);
      santa.rotation.z = santaState.dir * Math.cos(tt * 0.7) * 0.13;
      santa.userData.update(santaState.t);
      // Colourful gifts tumble down from the sleigh (FINAL 16)
      giftTimer -= dt;
      if (giftTimer <= 0 && fallingGifts.length < 6) {
        giftTimer = 1.8 + Math.random() * 1.4;
        const cols = [0x2e8b57, 0xf2a7c3, 0x4a7fc9, 0xc1272d, 0xf2c14e, 0x9b59b6];
        const grp = new THREE.Group();
        const c = cols[(Math.random() * cols.length) | 0];
        const bx = new THREE.Mesh(new THREE.BoxGeometry(11, 11, 11),
          new THREE.MeshStandardMaterial({ color: c, roughness: 0.55 }));
        const ribMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
        const rb1 = new THREE.Mesh(new THREE.BoxGeometry(11.6, 3, 3), ribMat);
        const rb2 = new THREE.Mesh(new THREE.BoxGeometry(3, 11.6, 3), ribMat);
        const rb3 = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 11.6), ribMat);
        grp.add(bx, rb1, rb2, rb3);
        const lid = new THREE.Mesh(new THREE.BoxGeometry(12.4, 3.2, 12.4),
          new THREE.MeshStandardMaterial({ color: c, roughness: 0.45 }));
        lid.position.y = 5.2; grp.add(lid);
        const dotMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
        for (let i = 0; i < 5; i++) {
          const dot = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 6), dotMat);
          dot.position.set(-3.6 + (i % 3) * 3.6, -2.5 + Math.floor(i / 3) * 5, 5.6);
          grp.add(dot);
        }
        const tag = new THREE.Mesh(new THREE.BoxGeometry(4.5, 3, 0.6),
          new THREE.MeshStandardMaterial({ color: 0xfff6d8, roughness: 0.6 }));
        tag.position.set(3.4, 8.6, 1.5); tag.rotation.z = -0.4; grp.add(tag);
        for (const sgn of [-1, 1]) {                    // little bow loops
          const loop = new THREE.Mesh(new THREE.TorusGeometry(2.6, 1.1, 6, 12), ribMat);
          loop.position.set(sgn * 2.8, 6.2, 0);
          loop.rotation.z = sgn * 0.7;
          grp.add(loop);
        }
        grp.position.set(santaState.x - santaState.dir * 30,
          santa.position.y - 6, -52);
        scene.add(grp);
        fallingGifts.push({ grp, vy: -15, vx: -santaState.dir * 22,
          rot: (Math.random() - 0.5) * 3.2, sway: Math.random() * 6.28 });
      }
      if (santaState.x < -180 || santaState.x > W + 180 || (B.mode !== 'sleepBed' && !santaState.manual)) {
        santaState = null; santa.visible = false; santa.rotation.z = 0;
        santaTimer = 5;   // auto repeat jab tak player uthe na
      }
    } else santa.visible = false;
    for (let i = fallingGifts.length - 1; i >= 0; i--) {
      const gf = fallingGifts[i];
      gf.vy -= 340 * dt;                                  // gravity
      gf.vy = Math.max(gf.vy, -260);                      // terminal velocity
      gf.grp.position.y += gf.vy * dt;
      gf.grp.position.x += gf.vx * dt;
      gf.vx *= (1 - dt * 0.35);                           // air drag
      gf.grp.rotation.z += gf.rot * dt;
      gf.grp.rotation.x += gf.rot * 0.6 * dt;
      const ground = snowTopY(gf.grp.position.x) + 7;
      if (gf.grp.position.y <= ground && gf.vy < 0) {
        gf.grp.position.y = ground;
        const impact = -gf.vy;
        if (impact > 55) {                               // bounce: energy loss
          puffSnow(gf.grp.position.x, ground - 4);       // ek hi jagah se snow
          gf.vy = impact * (0.32 + Math.random() * 0.14);
          gf.vx = (Math.random() - 0.5) * 90;             // har baar alag direction
          gf.rot = (Math.random() - 0.5) * 5;
        } else {                                          // settle in snow
          gf.vy = 0; gf.vx *= 0.4; gf.rot *= 0.3;
          gf.grp.rotation.z *= (1 - dt * 3);
          gf.grp.scale.multiplyScalar(Math.max(0, 1 - dt * 0.9));
          if (gf.grp.scale.x < 0.05) { scene.remove(gf.grp); fallingGifts.splice(i, 1); }
        }
      }
    }
  }
  // Chimney smoke: soft puffs rise, expand, drift and fade (live).
  smokeTimer -= dt;
  if (smokeOn && smokeTimer <= 0) {
    smokeTimer = 0.32;
    const sm = smokes[smokeIdx++ % smokes.length];
    sm.mesh.position.set(232 + 26, 74, -43);   // chimney top
    sm.vx = 4 + Math.random() * 6; sm.vy = 17 + Math.random() * 7;
    sm.life = 2.6; sm.mesh.visible = true;
  }
  for (const sm of smokes) {
    if (sm.life <= 0) continue;
    sm.life -= dt;
    const age = 2.6 - sm.life;
    sm.mesh.position.x += (sm.vx + age * 7) * dt;
    sm.mesh.position.y += sm.vy * dt;
    const sc = 7 + age * 11;
    sm.mesh.scale.set(sc, sc, 1);
    sm.mesh.material.opacity = Math.max(0, Math.min(0.5, sm.life * 0.28));
    if (sm.life <= 0) sm.mesh.visible = false;
  }
  for (const b of breaths) {
    if (b.life <= 0) continue;
    b.life -= dt;
    const age = b.max - b.life;
    b.mesh.position.x += b.vx * dt;
    b.mesh.position.y += b.vy * dt;
    b.vx *= (1 - dt * 1.6);
    const sc = 6 + age * 26;
    b.mesh.scale.set(sc * 1.35, sc, 1);
    b.mesh.material.opacity = Math.max(0, Math.min(0.55, b.life * 0.7));
    if (b.life <= 0) b.mesh.visible = false;
  }
  for (const tr of trees) tr.userData.update(t);
  // Full-screen snowfall (FINAL 5, tray toggle) + denser local burst
  // while cold. Sparkles twinkle; footprints fade.
  if (fullSnow) {
    fullSnow.visible = fullSnowOn;
    if (fullSnowOn) fullSnow.userData.update(dt, t);
  }
  snowfall.visible = B.mode === 'cold';
  if (snowfall.visible) {
    snowfall.position.set(B.x, FLOOR, 0);
    snowfall.userData.update(dt, t);
  }
  if (moving && B.y <= FLOOR + 2 && Math.abs(B.x - lastFootprintX) > 23) {
    lastFootprintX = B.x;
    stampFootprint(B.x, B.dir);
  }
  for (const p of puffs) {
    if (p.life <= 0) continue;
    p.life -= dt;
    p.vy -= 150 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.material.opacity = Math.max(0, Math.min(0.9, p.life * 1.6));
    if (p.life <= 0) p.mesh.visible = false;
  }
  for (const fp of footprints) {
    if (fp.life <= 0) continue;
    fp.life -= dt;
    fp.mesh.material.opacity = Math.max(0, Math.min(0.85, fp.life / 3));
    if (fp.life <= 0) fp.mesh.visible = false;
  }

  // FX canvas: cracks + web. Only clear/redraw when something is (or
  // was) on it — clearing a full-screen canvas every frame is waste.
  const fxActive = !!crack || B.mode === 'spiderClimb' || B.mode === 'spiderHang';
  // Keep the full-screen fx layer out of compositing entirely when idle
  // (lag fix: a transparent full-screen layer still costs GPU passes).
  if (fxActive !== fxWasActive) fx.style.display = fxActive ? 'block' : 'none';
  if (fxActive || fxWasActive) {
    fxCtx.clearRect(0, 0, fx.width, fx.height);
    drawCrack(t);
    if (B.mode === 'spiderClimb' || B.mode === 'spiderHang') drawWeb(B.corner, Math.sin(B.modeT * 1.7));
  }
  fxWasActive = fxActive;

  // Bubble follow (above head, clamped on-screen, flips near edges).
  // Transform writes only when it actually moved (DOM/compositor cost).
  if (t < bubbleUntil) {
    bubblePop = Math.min(1, bubblePop + dt * 5);
    const h = headScreen(bubbleWho);
    const bx = Math.max(118, Math.min(W - 118, h.x));
    const by = Math.max(104, Math.min(H - 6, h.y - 16 + Math.sin(t * 2.6) * 3));
    const pop = 0.6 + 0.4 * (1 - Math.pow(1 - bubblePop, 3));
    const wob = Math.sin(t * 2.6) * 1.4;
    if (Math.abs(bx - bubbleLastX) > 0.4 || Math.abs(by - bubbleLastY) > 0.4 || bubblePop < 1) {
      bubbleLastX = bx; bubbleLastY = by;
      bubbleEl.style.transform = `translate(${bx}px, ${by}px) translate(-50%, -100%) rotate(${wob}deg) scale(${pop})`;
    }
    bubbleEl.classList.toggle('flip', h.x < 160);
  } else if (bubbleEl.classList.contains('show')) {
    bubbleEl.classList.remove('show');
    bubbleLastX = -9999;
  }

  // Floating emotes
  for (const e of emotePool) {
    if (e.life <= 0) continue;
    e.life -= dt;
    e.x += e.vx * dt; e.y -= e.vy * dt;
    e.el.style.transform = `translate(${e.x}px, ${e.y}px) scale(${0.8 + (1.6 - e.life) * 0.25})`;
    e.el.style.opacity = String(Math.max(0, Math.min(1, e.life)));
  }

  if (debugOn && t - debugLastWrite > 0.5) {
    debugLastWrite = t;
    debugEl.textContent =
      `Black Boy ${VERSION} | mode=${B.mode} (${B.modeT.toFixed(1)}s) emotion=${B.emotion}\n` +
      `fps=${fpsShown}/${fpsCap} paused=${paused} nextAuto=${B.nextAuto.toFixed(1)}s\n` +
      `pos=${Math.round(B.x)},${Math.round(B.y)} lastAction=${lastAction} loaded=${boy.loaded}\n` +
      `clickThrough=${ignoreNow ? 'ON (clicks pass)' : 'ARMED (on pet)'} drag=${drag.dragging} active=${drag.active} follow=${followCursor}\n` +
      `dragEvent=${lastDragEvent} paused=${paused} contextLost=${contextLost} coupleSide=${B.couple.boySide}`;
  }

  reportZones(t);
  renderer.render(scene, camera);
}
requestAnimationFrame(update);
// Launch marker: if this bubble does not say FINAL, an old copy is running.
setTimeout(() => { doWave(); say(`Black Boy ${VERSION} 👋`, 3.6); }, 600);
window.petAPI?.ready?.();

// ---------- Mouse: click-through overlay, pet vs drag ----------
// Clicks pass through to apps below everywhere except on the
// character. Main arms the window when the global cursor enters the
// zones reported here (poll), and forwarded mousemove below is a
// second arming path. During drag, main streams the global cursor.
const drag = createDragTracker(5);
let cursorInfo = { x: -1, y: -1 };
function overCharacter(mx, my) {
  // FINAL 4 click fix: pet/drag response ONLY on his actual body
  // (bodyHit, small margin). The old 2.1x ellipse meant clicks well
  // beside him still triggered a pet reaction. Clicks near but not
  // on him now miss here AND miss the arm zone in main, so they pass
  // through to the app below with no response.
  const h = heightPx();
  if (B.mode === 'sleepBed' && B.sleepPlan &&
      overBed(mx, my, B.sleepPlan, H, unitPx())) return 'boy';
  if (!isSleepMode(B.mode) && bodyHit(mx, my, B.x, B.y, H, h)) return 'boy';
  if (G.active && bodyHit(mx, my, G.x, G.y, H, h)) return 'girl';
  return null;
}
// Hover-arm test (slightly larger than the body, matches the zone
// reported to main): arms click-through just before the cursor
// reaches him so drag grabs reliably, without consuming nearby clicks.
function overArmZone(mx, my) {
  const h = heightPx();
  const z = characterZone(B.x, B.y, H, h);
  if (overEllipse(mx, my, z.cx, z.cy, z.rx, z.ry)) return true;
  if (B.mode === 'sleepBed' && B.sleepPlan &&
      overBed(mx, my, B.sleepPlan, H, unitPx())) return true;
  return false;
}
// Report grab zones to main whenever they move (throttled, deduped).
function reportZones(now) {
  if (now - lastZoneSent < 0.033) return;
  const h = heightPx();
  const zones = [characterZone(B.x, B.y, H, h)];
  if (G.active) zones.push(characterZone(G.x, G.y, H, h));
  // Bed blocks clicks ONLY while he is sleeping in it.
  if (B.mode === 'sleepBed' && B.sleepPlan) zones.push(bedZone(B.sleepPlan, H, unitPx()));
  const key = zones.map(z => `${Math.round(z.cx)},${Math.round(z.cy)}`).join('|') + B.mode;
  if (key === lastZoneKey) return;
  lastZoneKey = key; lastZoneSent = now;
  window.petAPI?.setZones?.(zones);
}
function startFollow() {
  followCursor = true;
  cancelBed(); snowfall.visible = false;
  table.visible = false; chai.visible = false; hammer.visible = false; mask.visible = false; rose.visible = false;
  if (G.active) { G.active = false; girl.root.visible = false; girlShadow.visible = false; }
  B.scaleExtra = 1; boy.root.visible = true;
  window.petAPI?.setDragging?.(true);   // main streams cursor + stays armed
  setMode('drag'); setEmotion('surprised', 2);
  say('Pakda! Ab cursor ke saath 😎 click = chhodo', 2.6);
  lastDragEvent = 'follow-start (double-click)';
  interact();
}
function endFollow() {
  followCursor = false;
  window.petAPI?.setDragging?.(false);
  B.vy = 0; setMode('fall');
  lastDragEvent = 'follow-end (click)';
  interact();
}
function moveBoyToCursor(x, y) {
  const prevX = B.x;
  B.x = Math.max(50, Math.min(W - 50, x));
  B.y = Math.max(FLOOR, Math.min(H - 300, H - y - heightPx() * 0.5));
  if (B.x !== prevX) B.dir = B.x > prevX ? 1 : -1;
}
function finishGesture() {
  const who = drag.who;
  const result = drag.up();
  if (!followCursor) window.petAPI?.setDragging?.(false);
  lastDragEvent = 'gesture:' + result + (who ? ':' + who : '');
  if (result === 'drop') {
    B.vy = 0;
    setMode('fall');                       // falls to floor on same side, sits dizzy, gets up
    interact();
  } else if (result === 'click' && who === 'girl') {
    interact();
    G.emotion = 'love';
    say('Hehe 💕', 2, 'girl');
    const h = headScreen('girl');
    burst(['💖', '💕', '✨'], h.x, h.y + 30, 6);
  } else if (result === 'click' && isSleepMode(B.mode)) {
    wakeBoy();                       // click him / the bed = wake up
  } else if (result === 'click') {
    // Double-click the boy = follow-cursor mode (drag fallback).
    const nowS = performance.now() / 1000;
    if (nowS - lastBoyClickAt < 0.45 &&
        Math.hypot(B.x - lastBoyClickX, B.y - lastBoyClickY) < 90) {
      lastBoyClickAt = -9;
      startFollow();
      return;
    }
    lastBoyClickAt = nowS; lastBoyClickX = B.x; lastBoyClickY = B.y;
    if (B.mode === 'tableSit') {
      interact(); setEmotion('love', 2.4);
      say('Cheers! ☕💖', 2.4);
      const h = headScreen('boy');
      burst(['💖', '☕', '✨'], h.x, h.y + 30, 6);
    } else doPet();
  }
}
function dragMoveTo(x, y, buttons) {
  if (followCursor) { moveBoyToCursor(x, y); return; }
  // buttons may be undefined/null from the main-process cursor stream:
  // that means "unknown", never "released" (FINAL 2 trap fix). Real
  // release detection comes from DOM mousemove/mouseup + watchdog.
  const ev = drag.move(x, y, buttons == null ? 1 : buttons);
  if (ev === 'released') { lastDragEvent = 'released-missed-mouseup'; finishGesture(); return; }
  if (ev === 'drag-start') {
    cancelBed(); snowfall.visible = false;
    table.visible = false; chai.visible = false; hammer.visible = false; mask.visible = false; rose.visible = false;
    if (G.active) { G.active = false; girl.root.visible = false; girlShadow.visible = false; }
    B.scaleExtra = 1; boy.root.visible = true;
    window.petAPI?.setDragging?.(true);   // main keeps window armed all drag
    setMode('drag'); setEmotion('surprised', 2);
    say('Arre arre! 😲', 1.8);
    lastDragEvent = 'drag-start';
    interact();
  }
  if (drag.dragging) moveBoyToCursor(x, y);
}
window.addEventListener('mousemove', (e) => {
  try {
    // Arming path 2: forwarded mousemove over the character asks main
    // to arm immediately (main's cursor poll is path 1).
    if (ignoreNow && overArmZone(e.clientX, e.clientY)) window.petAPI?.arm?.();
    dragMoveTo(e.clientX, e.clientY, e.buttons);
  } catch (err) { reportError('mousemove', err); }
});
// Cursor stream from main (global polling): drives drag-follow even if
// DOM mousemove stops, and feeds the debug overlay.
window.petAPI?.onCursor?.((c) => {
  try {
    cursorInfo = c;
    if (drag.dragging || followCursor) dragMoveTo(c.x, c.y, c.buttons);
  } catch (err) { reportError('cursor', err); }
});
window.addEventListener('mousedown', (e) => {
  try {
    if (followCursor) { endFollow(); return; }   // click drops him
    const sx = e.clientX, sy = e.clientY;
    const who = overCharacter(sx, sy);            // body only (FINAL 4)
    lastDragEvent = 'mousedown:' + (who || 'miss');
    if (who) {
      drag.down(sx, sy, who);
      window.petAPI?.setDragging?.(true);
    }
  } catch (err) { reportError('mousedown', err); }
});
window.addEventListener('dblclick', (e) => {
  try {
    if (!followCursor && !isSleepMode(B.mode) && overCharacter(e.clientX, e.clientY) === 'boy') startFollow();
  } catch (err) { reportError('dblclick', err); }
});
window.addEventListener('mouseup', () => {
  try { finishGesture(); } catch (err) { reportError('mouseup', err); }
});
window.addEventListener('blur', () => {
  if (followCursor) endFollow();
  else if (drag.active) finishGesture();
});

// ---------- Tray actions ----------
window.petAPI?.onAction((action, value) => {
  try {
    lastAction = action;
    window.petAPI?.ack?.(action);
    // Any deliberate tray action wakes the pet: a stuck `paused` from a
    // missed unlock event must never make the menu look dead.
    if (action !== 'pause') { paused = false; pausedSince = null; }
    if (!['pause', 'debug', 'size', 'fps', 'clickThrough', 'dragMode', 'fullSnow', 'snowStyle'].includes(action) &&
        (followCursor || drag.active)) {
      followCursor = false; drag.cancel(); window.petAPI?.setDragging?.(false);
      lastDragEvent = 'tray-clear:' + action;
    }
    if (action !== 'pause' && action !== 'debug') interact();
    switch (action) {
      case 'wave': doWave(); break;
      // every action below says something in the bubble (ack)
      case 'dance': doDance(); break;
      case 'table': doTable(); break;
      case 'boo': doBoo(); break;
      case 'hammer': doHammer(); break;
      case 'spider': doSpider(); break;
      case 'girlfriend': doGirlfriend(); break;
      case 'auntyPrank': setMode('toHouse'); break;
      case 'santaNow':
        if (santa && !santaState) {
          santaDir = -santaDir; santaCount++;
          const dir = santaDir;
          santaState = { dir, x: dir > 0 ? -140 : W + 140, y: H * 0.78, t: 0, manual: true, land: santaCount % 2 === 0 };
          santa.visible = true;
        }
        break;
      case 'cold': doCold(); break;
      case 'fullSnow':
        fullSnowOn = !!value;
        say(fullSnowOn ? 'Snowfall ON ❄️' : 'Snowfall OFF', 1.8);
        break;
      case 'snowStyle':
        snowStyle = value; fullSnowOn = true; rebuildFullSnow();
        say('Snow style badal gaya ❄️✨', 1.8);
        break;
      case 'clickThrough': say(value ? 'Click-Through ON 👆' : 'Click-Through OFF (sab click yahin)', 2); break;
      case 'dragMode': say(value ? 'Drag Mode ON ✋ bada grab zone' : 'Drag Mode OFF', 2); break;
      case 'size': sizeMul = value; say('Size badal gaya 📏', 1.6); break;
      case 'fps': fpsCap = value; say(`FPS ${value} ⚡`, 1.6); break;
      case 'debug':
        debugOn = !debugOn;
        debugEl.style.display = debugOn ? 'block' : 'none';
        say(debugOn ? 'Debug ON 🔍' : 'Debug OFF', 1.6);
        break;
      case 'sleepToggle':
        if (isSleepMode(B.mode)) wakeBoy();
        else doSleep();
        break;
      case 'pause':
        paused = !!value;
        pausedSince = paused ? performance.now() / 1000 : null;
        if (!paused) lastFrameWall = performance.now() / 1000;
        break;
      default: console.warn('[Black Boy] unknown tray action', action);
    }
  } catch (err) { reportError('tray:' + action, err); }
});
