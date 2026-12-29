import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { rigMesh, applyRigPose, shapeCharacterGeometry, BONE, TARGET_H } from './rig.js';
import { FACE } from './face.js';
import { BED } from './sleep.js';

// Real GLB characters (Tripo). Models are static single meshes in T-pose
// with no skeleton, so rig.js auto-rigs them at load time (procedural
// skinning by body region) and the renderer animates real bones: arms hang
// and swing, legs step with knee bend. Swapping in regenerated models
// later needs NO code change: just replace the two files below — the new
// model is auto-normalized (TARGET_H tall, feet at y=0, centred, facing
// +Z) and auto-rigged the same way.
const MODEL_FILES = {
  boy: 'boy-v3-light.glb',
  girl: 'girl-v3-light.glb',
  santa: 'santa-light.glb',
  reindeer: 'reindeer-light.glb',
  sleigh: 'sleigh-light.glb'
};

const mat = (color, rough = 0.65, metal = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

function ball(r, material, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 22), material);
  m.scale.set(sx, sy, sz);
  return m;
}
function limb(radius, len, material) {
  const geo = new THREE.CapsuleGeometry(radius, len, 6, 14);
  geo.translate(0, -len / 2, 0);
  return new THREE.Mesh(geo, material);
}

// Cute placeholder shown while the GLB loads (and if loading fails),
// so the pet is never invisible or crashed.
function buildPlaceholder(kind) {
  const g = new THREE.Group();
  const bodyMat = mat(kind === 'girl' ? 0xf4a7bc : 0x1d1d24, 0.8);
  const skin = mat(0xffd9bd, 0.55);
  const body = ball(0.52, bodyMat, 1, 1.25, 0.85);
  body.position.y = 0.85;
  const head = ball(0.46, skin, 0.96, 1, 0.92);
  head.position.y = 1.85;
  const hair = ball(0.48, mat(kind === 'girl' ? 0x6b4230 : 0x17141c, 0.55), 1, 0.9, 0.98);
  hair.position.set(0, 2.0, -0.05);
  g.add(body, head, hair);
  return g;
}

async function loadModelBytes(kind) {
  // Preferred: preload reads the file from disk (works under file://,
  // where fetch() of a local .glb is CORS-blocked in Electron).
  if (typeof window !== 'undefined' && window.petAPI?.readModel) {
    const data = await window.petAPI.readModel(kind);
    if (data) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    throw new Error('model file not found: ' + MODEL_FILES[kind]);
  }
  // Fallback for plain-browser preview.
  const res = await fetch('../assets/' + MODEL_FILES[kind]);
  if (!res.ok) throw new Error('fetch failed: ' + res.status);
  return res.arrayBuffer();
}

// ---- Face: clean blink only (v6) ----
// Skin-matched eyelid shells over the baked eyes. NO lash band (it read
// as ugly eyebrows), NO nose bump/shadow, NO mouth arc, NO sparkles
// (they made the face look swollen and dirty). Lids are invisible while
// open; a blink is a quick skin-coloured flicker over the eye.
function buildFace(kind, headBone) {
  const f = FACE[kind] || FACE.boy;
  const group = new THREE.Group();
  // v7 blink: NO visible disc. Lids are transparent, fade in only
  // during the ~0.16s blink, flatter and smaller than the eye, so at
  // pet size it reads as a natural flicker, not a fake eyebrow/disc.
  const lidMat = new THREE.MeshStandardMaterial({
    color: f.lid, roughness: 1, metalness: 0, transparent: true, opacity: 0,
    depthWrite: false
  });
  const lids = [];
  for (const side of [1, -1]) {
    const geo = new THREE.SphereGeometry(1, 24, 18);
    geo.translate(0, -1, 0);               // pivot at top edge, grows down
    const lid = new THREE.Mesh(geo, lidMat.clone());
    lid.position.set(side * f.eyeX, f.eyeY + f.eyeR * 0.95, f.eyeZ);
    lid.rotation.y = side * 0.3;
    lid.rotation.x = -0.08;
    lid.scale.set(f.eyeR * 0.6, 0.001, f.eyeR * 0.08);
    lid.visible = false;
    lid.frustumCulled = false;
    group.add(lid);
    lids.push(lid);
  }
  headBone.add(group);

  const state = { next: 1.2 + Math.random() * 2.5, phase: -1, double: false, closed: 0 };
  function update(dt, emotion) {
    let target = 0;
    if (emotion === 'sleepy') target = 0.55;
    else if (emotion === 'laugh') target = 0.18;
    else if (emotion === 'love' || emotion === 'shy') target = 0.12;
    else if (emotion === 'sad' || emotion === 'bored') target = 0.18;
    state.next -= dt;
    if (state.phase < 0 && state.next <= 0) {
      state.phase = 0;
      state.double = Math.random() < 0.2;
    }
    if (state.phase >= 0) {
      state.phase += dt / 0.14;                    // one blink = 0.14s
      const p = state.phase;
      const blinkCurve = p < 0.4 ? p / 0.4 : Math.max(0, 1 - (p - 0.4) / 0.6);
      target = Math.max(target, blinkCurve);
      if (p >= 1) {
        if (state.double) { state.double = false; state.phase = -0.6; }
        else { state.phase = -1; state.next = 2.2 + Math.random() * 3; }
      }
    } else if (state.phase < -0.01 && state.phase > -1) {
      state.phase += dt / 0.14;
      if (state.phase >= -0.01) state.phase = 0;
    }
    state.closed += (target - state.closed) * Math.min(1, dt * 30);
    const c = Math.max(0, Math.min(1, state.closed));
    for (let i = 0; i < 2; i++) {
      let lidClosed = c;
      if (emotion === 'wink' && i === 1) lidClosed = Math.max(lidClosed, 0.92);
      lids[i].scale.y = Math.max(0.001, f.eyeR * lidClosed * 0.5);
      lids[i].material.opacity = Math.min(0.88, lidClosed * 1.05);
      lids[i].visible = lidClosed > 0.03;
    }
  }
  return { update };
}

export function createCharacter(kind, onError) {
  const root = new THREE.Group();   // positioned/scaled in screen px by renderer
  const body = new THREE.Group();   // whole-body tilt/bob, pivot at feet
  const squash = new THREE.Group(); // squash & stretch, pivot at feet
  root.add(body);
  body.add(squash);

  const placeholder = buildPlaceholder(kind);
  squash.add(placeholder);

  // Prop anchors (in character units, TARGET_H tall). Reparented onto the
  // rig bones once the model loads; these are pre-load fallbacks.
  const handR = new THREE.Group(); handR.position.set(0.8, 1.58, 0.05);
  const handL = new THREE.Group(); handL.position.set(-0.8, 1.58, 0.05);
  const chest = new THREE.Group(); chest.position.set(0, 1.3, 0.52);
  const head = new THREE.Group(); head.position.set(0, 1.9, 0.03);
  squash.add(handR, handL, chest, head);

  const character = {
    root, body, squash, anchors: { handR, handL, chest, head },
    isGirl: kind === 'girl', loaded: false, bones: null, rigPose: null, face: null,
    setRigPose(pose) {
      this.rigPose = pose;
      if (this.bones) applyRigPose(this.bones, pose);
    },
    updateFace(dt, emotion) {
      if (this.face) this.face.update(dt, emotion);
    }
  };

  loadModelBytes(kind)
    .then((buffer) => new Promise((resolve, reject) => {
      new GLTFLoader().parse(buffer, '', resolve, reject);
    }))
    .then((gltf) => {
      const model = gltf.scene;
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.frustumCulled = false;
        // Matte finish (hair-shine + duplicated-hair fix): Tripo's
        // metallic-roughness map has near-mirror patches that blow out
        // as white shine, and its normal map doubles every hair strand
        // (the "duplicate hair" look). Keep ONLY the baked colour
        // texture: no roughness/metalness/normal maps, roughness 1,
        // FrontSide only so inner shell faces never show through.
        const m = o.material;
        o.material = new THREE.MeshStandardMaterial({
          map: m?.map || null,
          roughness: 1,
          metalness: 0,
          envMapIntensity: 0,
          side: THREE.FrontSide,
          color: new THREE.Color(0xffffff)
        });
        if (o.material.map) o.material.map.anisotropy = 8;
        // Girl cleanup (FINAL 2): clothes looked washed-out and bad.
        // The old filter DESATURATED her (0.85) and blurred her, which
        // made the cream sweater / pink skirt look dirty. Now richer
        // colour, a touch more contrast, NO blur.
        if (false && kind === 'girl' && o.material.map?.image) { // FINAL 80: new HY3D girl texture is already clean, no orange-hair filter
          try {
            const img = o.material.map.image;
            const cv = document.createElement('canvas');
            cv.width = img.width; cv.height = img.height;
            const g2 = cv.getContext('2d');
            g2.filter = 'saturate(1.22) contrast(1.06) brightness(1.10)';
            g2.drawImage(img, 0, 0);
            // Selective hair fix: her baked hair is bright copper-orange.
            // Global desaturation washed out her clothes, global
            // saturation made the hair worse — so only strongly orange
            // pixels (hair, not skin/pink skirt/cream sweater) are
            // pulled toward brown.
            try {
              const id = g2.getImageData(0, 0, cv.width, cv.height);
              const d = id.data;
              for (let i = 0; i < d.length; i += 4) {
                const r = d[i], g = d[i + 1], b = d[i + 2];
                const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                if (mx > 60 && mx < 245 && r === mx && r - b > 40 && g - b > 12 && r - g > 20) {
                  // hair: copper-orange -> deep chestnut brown
                  const grey = (r + g + b) / 3;
                  d[i] = Math.round((r + (grey - r) * 0.62) * 0.72);
                  d[i + 1] = Math.round((g + (grey - g) * 0.62) * 0.78);
                  d[i + 2] = Math.round((b + (grey - b) * 0.62) * 0.90);
                } else if (mx < 95 && mx - mn < 42) {
                  // dirty grey-brown smudges on clothes/skin -> lift clean
                  d[i] = Math.min(255, Math.round(r * 1.35 + 14));
                  d[i + 1] = Math.min(255, Math.round(g * 1.35 + 14));
                  d[i + 2] = Math.min(255, Math.round(b * 1.38 + 18));
                }
              }
              g2.putImageData(id, 0, 0);
            } catch { /* keep filtered texture */ }
            const tex = new THREE.CanvasTexture(cv);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = 8;
            tex.flipY = o.material.map.flipY;
            o.material.map = tex;
          } catch { /* keep original texture */ }
        }
      });
      // Auto-normalize geometry itself to character units (TARGET_H tall,
      // feet at y=0, centred x/z) so the auto-rig bones live in the same
      // space as props/anchors.
      const meshes = [];
      model.traverse((o) => { if (o.isMesh) meshes.push(o); });
      if (!meshes.length) throw new Error('no mesh in model');
      meshes.sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count);
      const main = meshes[0];
      // FINAL 82: gltfpack-quantized models (girl) store positions as
      // Uint16 ints; writing normalized floats back into that array
      // truncated them to 0/1 and the girl collapsed invisible.
      // Convert position/normal/uv to Float32 before normalizing.
      for (const mesh of meshes) {
        const geo = mesh.geometry;
        for (const name of ['position', 'normal', 'uv']) {
          const attr = geo.attributes[name];
          if (!attr || attr.array instanceof Float32Array) continue;
          const out = new Float32Array(attr.count * attr.itemSize);
          for (let i = 0; i < attr.count; i++) {
            out[i * attr.itemSize] = attr.getX(i);
            if (attr.itemSize > 1) out[i * attr.itemSize + 1] = attr.getY(i);
            if (attr.itemSize > 2) out[i * attr.itemSize + 2] = attr.getZ(i);
          }
          geo.setAttribute(name, new THREE.BufferAttribute(out, attr.itemSize));
        }
      }
      main.geometry.computeBoundingBox();
      const box = main.geometry.boundingBox;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const s = TARGET_H / (size.y || 1);
      const normalize = (geo) => {
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          pos.setXYZ(i,
            (pos.getX(i) - center.x) * s,
            (pos.getY(i) - box.min.y) * s,
            (pos.getZ(i) - center.z) * s);
        }
        pos.needsUpdate = true;
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
      };
      normalize(main.geometry);
      // Girl belly/clothes reshape (see rig.js shapeCharacterGeometry).
      shapeCharacterGeometry(main.geometry.attributes.position, kind);
      main.geometry.computeBoundingBox();
      main.geometry.computeBoundingSphere();
      // Auto-rig: procedural skinning + bone hierarchy (see rig.js).
      const { mesh: skinned, bones, layout } = rigMesh(main, kind);
      squash.remove(placeholder);
      squash.add(skinned);
      for (const extra of meshes.slice(1)) { // rare extra parts ride along static
        normalize(extra.geometry);
        extra.frustumCulled = false;
        squash.add(extra);
      }
      character.bones = bones;
      if (character.rigPose) applyRigPose(bones, character.rigPose);
      // Props follow the real bones now: hammer/rose in the right hand,
      // chai at the chest, spider mask on the head.
      bones[BONE.forearmR].add(handR);
      handR.position.set(-(layout.wristX - layout.elbowX), 0, 0);
      handR.rotation.set(0, 0, 0); handR.scale.setScalar(1);
      bones[BONE.forearmL].add(handL);
      handL.position.set(layout.wristX - layout.elbowX, 0, 0);
      handL.rotation.set(0, 0, 0); handL.scale.setScalar(1);
      bones[BONE.chest].add(chest);
      chest.position.set(0, 0.04, 0.44);
      chest.rotation.set(0, 0, 0); chest.scale.setScalar(1);
      bones[BONE.head].add(head);
      head.position.set(0, 0.5, 0.03);
      head.rotation.set(0, 0, 0); head.scale.setScalar(1);
      character.face = buildFace(kind, bones[BONE.head]);
      character.loaded = true;
    })
    .catch((err) => {
      console.error('Black Boy model load failed:', kind, err);
      if (onError) onError('Model load nahi hua 😢 assets folder check karo');
    });

  return character;
}

// ---- Props ----
export function buildTable() {
  // FINAL 50: 2D image table + MacBook with glowing Apple logo
  // facing the viewer (Harsh: table 2D karo, laptop bhi rakho).
  const g = new THREE.Group();
  const tex = new THREE.TextureLoader().load('../assets/table.png');
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0.97, depthWrite: false
  }));
  sprite.scale.set(1.55, 1.66, 1);          // table.png aspect 560x599
  sprite.position.y = 0.83;
  g.add(sprite);
  return g;
}

export function buildChai() {
  // Realistic mug (FINAL 4): tapered ceramic body, rim ring, chai
  // surface just below the rim, handle loop on the -X side (outward
  // from his right hand, fingers through it), coloured band, soft
  // steam. Group origin = cup centre; renderer orients it upright in
  // world space and tilts the rim toward his mouth as he sips, so the
  // drinking direction is always obvious.
  const g = new THREE.Group();
  const ceramic = mat(0xb91f2e, 0.32);   // deep red mug, reads clearly
  const band = mat(0xf7f2ea, 0.4);
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.118, 0.088, 0.19, 32, 1, true), ceramic);
  g.add(body);
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.088, 32), ceramic);
  bottom.rotation.x = Math.PI / 2;
  bottom.position.y = -0.095;
  g.add(bottom);
  const stripe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.113, 0.104, 0.045, 32, 1, true), band);
  stripe.position.y = -0.035;
  g.add(stripe);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.116, 0.013, 10, 36), ceramic);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.095;
  g.add(rim);
  // Chai surface: warm milky-brown, just below the rim, slight gloss.
  const tea = new THREE.Mesh(new THREE.CircleGeometry(0.108, 32),
    new THREE.MeshStandardMaterial({ color: 0xa35a24, roughness: 0.18, metalness: 0 }));
  tea.rotation.x = -Math.PI / 2;
  tea.position.y = 0.082;
  g.add(tea);
  const teaShine = new THREE.Mesh(new THREE.CircleGeometry(0.045, 20),
    new THREE.MeshBasicMaterial({ color: 0xd99a55, transparent: true, opacity: 0.55 }));
  teaShine.rotation.x = -Math.PI / 2;
  teaShine.position.set(-0.03, 0.084, 0.025);
  g.add(teaShine);
  // Handle: vertical loop on the -X side, attached top and bottom.
  const handle = new THREE.Mesh(
    new THREE.TorusGeometry(0.062, 0.016, 10, 24, Math.PI), ceramic);
  handle.position.set(-0.118, 0, 0);
  handle.rotation.z = Math.PI / 2;   // arc bulges out to -X
  g.add(handle);
  // Soft steam puffs (flattened, translucent), rising from the surface.
  const steam = [];
  for (let i = 0; i < 3; i++) {
    const puff = ball(0.034,
      new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, roughness: 1 }),
      1, 1.5, 1);
    puff.position.set((i - 1) * 0.035, 0.16 + i * 0.07, 0);
    g.add(puff);
    steam.push(puff);
  }
  g.userData.steam = steam;
  g.visible = false;
  return g;
}

export function buildHammer() {
  const g = new THREE.Group();
  const handle = limb(0.035, 0.42, mat(0xa06a3c, 0.8));
  handle.rotation.x = Math.PI; // grip at origin, head up
  g.add(handle);
  const head = ball(0.13, mat(0x5a5f6b, 0.35, 0.7), 1.7, 0.95, 0.95);
  head.position.y = 0.48;
  g.add(head);
  g.visible = false;
  return g;
}

export function buildRose() {
  // FINAL 83: real rose — cupped spiral petals (partial spheres, velvet
  // red gradient), green calyx/sepals, serrated leaves, thorny stem.
  const g = new THREE.Group();
  const stemMat = mat(0x2f7a3d, 0.75);
  const stem = limb(0.02, 0.46, stemMat);
  stem.rotation.x = Math.PI; stem.rotation.z = 0.06;
  g.add(stem);
  for (const [ly, sgn] of [[0.15, 1], [0.27, -1]]) {          // leaves
    const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.19, 10), mat(0x35965a, 0.7));
    leaf.scale.set(1, 1, 0.32);
    leaf.position.set(sgn * 0.085, ly, 0);
    leaf.rotation.z = sgn * -1.15;
    g.add(leaf);
    const vein = limb(0.006, 0.15, mat(0x1e5c32, 0.8));
    vein.position.set(sgn * 0.03, ly + 0.01, 0.012); vein.rotation.z = sgn * 1.15;
    g.add(vein);
  }
  for (const [ty, sgn] of [[0.2, 1], [0.33, -1]]) {           // thorns
    const thorn = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.045, 6), mat(0x7a4a2b, 0.8));
    thorn.position.set(sgn * 0.028, ty, 0); thorn.rotation.z = sgn * -1.25; g.add(thorn);
  }
  const calyx = ball(0.055, stemMat, 1, 1.25, 1);              // green cup under bloom
  calyx.position.y = 0.455; g.add(calyx);
  for (let i = 0; i < 5; i++) {                                 // sepals
    const a = (i / 5) * Math.PI * 2;
    const sep = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.11, 8), stemMat);
    sep.scale.z = 0.4;
    sep.position.set(Math.sin(a) * 0.05, 0.48, Math.cos(a) * 0.05);
    sep.rotation.z = Math.sin(a) * 0.85; sep.rotation.x = -Math.cos(a) * 0.85;
    g.add(sep);
  }
  // Cupped petals: partial sphere shells opening upward/outward,
  // outer ring deep red, inner rings brighter, spiral offset.
  const rings = [
    { n: 8, r: 0.082, y: 0.50, s: 0.085, tilt: 1.0, col: 0xa30f2c },
    { n: 7, r: 0.062, y: 0.535, s: 0.072, tilt: 0.72, col: 0xc2183a },
    { n: 6, r: 0.042, y: 0.565, s: 0.058, tilt: 0.45, col: 0xdd2b4e },
    { n: 5, r: 0.024, y: 0.59, s: 0.045, tilt: 0.22, col: 0xef4a6b }
  ];
  rings.forEach((ring, ri) => {
    for (let i = 0; i < ring.n; i++) {
      const a = (i / ring.n) * Math.PI * 2 + ri * 0.55;
      const geo = new THREE.SphereGeometry(ring.s, 18, 12, 0, Math.PI * 1.15, 0, Math.PI * 0.62);
      const petal = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: ring.col, roughness: 0.55, metalness: 0, side: THREE.DoubleSide
      }));
      petal.scale.set(1, 1.25, 1);
      petal.position.set(Math.sin(a) * ring.r, ring.y, Math.cos(a) * ring.r);
      petal.rotation.y = a;
      petal.rotation.x = ring.tilt * 0.55;
      petal.rotation.z = Math.sin(a) * ring.tilt * 0.4;
      g.add(petal);
    }
  });
  const bud = ball(0.04, mat(0x8f0c26, 0.5), 1, 1.35, 1);       // spiral centre
  bud.position.y = 0.615; g.add(bud);
  const swirl = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.009, 8, 20), mat(0xd81f3e, 0.5));
  swirl.position.y = 0.65; swirl.rotation.x = Math.PI / 2.4; g.add(swirl);
  g.visible = false;
  return g;
}

export function buildSpiderMask() {
  const g = new THREE.Group();
  const red = mat(0xc1272d, 0.55);
  const shell = ball(0.465, red, 0.97, 1.05, 0.98);  // FINAL 33: sleek full face
  g.add(shell);
  // Raised web lines (original design, not Marvel)
  const lineMat = mat(0x7d161c, 0.6);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2 + i * 0.045, 0.006, 6, 40), lineMat);
    ring.position.z = 0.40 - i * 0.045;
    g.add(ring);
    const spoke = limb(0.006, 0.42, lineMat);
    spoke.position.set(Math.sin(a) * 0.02, Math.cos(a) * 0.02, 0.435);
    spoke.rotation.z = a + Math.PI;
    g.add(spoke);
  }
  for (const side of [-1, 1]) { // big white lenses, black frames
    const frame = ball(0.105, mat(0x14141a, 0.5), 0.8, 1.35, 0.4);
    frame.position.set(0.16 * side, 0.06, 0.41);
    frame.rotation.z = side * -0.38;
    g.add(frame);
    const lens = ball(0.085, mat(0xf4f7fa, 0.15), 0.78, 1.32, 0.42);
    lens.position.set(0.16 * side, 0.06, 0.43);
    lens.rotation.z = side * -0.38;
    g.add(lens);
  }
  g.visible = false;
  return g;
}

// ---- Blocky voxel bed (FINAL 4 sleep emote) ----
// Original blocky design in the spirit of a voxel-game bed: wooden
// plank frame + headboard, white mattress + pillow, red pixel-checker
// blanket draped over the foot half. Local space (character units):
// headboard at -X, foot at +X, floor at y=0, centred on x/z.
// Renderer mirrors it (scale.x = -1) for the right corner.
function pixelTexture(draw, size = 64) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter;      // crisp voxel pixels
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
function woodTexture() {
  return pixelTexture((g, s) => {
    const browns = ['#9a6a3c', '#8a5a30', '#a57647', '#7d5029'];
    const plank = s / 4;
    for (let p = 0; p < 4; p++) {
      g.fillStyle = browns[p % browns.length];
      g.fillRect(0, p * plank, s, plank);
      for (let i = 0; i < 90; i++) {           // pixel grain
        g.fillStyle = browns[(Math.random() * browns.length) | 0];
        g.fillRect((Math.random() * s / 4 | 0) * 4, p * plank + (Math.random() * plank / 4 | 0) * 4, 4, 4);
      }
      g.fillStyle = '#5f3d1e';                 // plank seam
      g.fillRect(0, p * plank, s, 2);
    }
  });
}
function blanketTexture() {
  return pixelTexture((g, s) => {
    const reds = ['#c1272d', '#b01e28', '#d03438', '#a51b24'];
    const cell = s / 8;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      g.fillStyle = reds[((x + y) % 2) * 2 + ((x * 7 + y * 3) % 2)];
      g.fillRect(x * cell, y * cell, cell, cell);
    }
  });
}
export function buildBed() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.85 });
  const darkWood = mat(0x6b4423, 0.85);
  const mattressMat = mat(0xf6f1e7, 0.95);
  const pillowMat = mat(0xffffff, 0.95);
  const blanketMat = new THREE.MeshStandardMaterial({ map: blanketTexture(), roughness: 0.95 });
  const foldMat = mat(0xe05555, 0.95);
  const box = (sx, sy, sz, material, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const L = BED.length, D = BED.depth;
  // Legs + frame
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    box(0.17, 0.16, 0.17, darkWood, sx * (L / 2 - 0.18), 0.08, sz * (D / 2 - 0.14));
  box(L, 0.24, D, wood, 0, 0.26, 0);                       // frame, top 0.38
  box(L, 0.10, 0.09, wood, 0, 0.43, D / 2 - 0.045);        // front rail
  box(L, 0.10, 0.09, wood, 0, 0.43, -(D / 2 - 0.045));     // back rail
  // Headboard (tall, at -X) + posts + top rail
  box(0.16, 1.24, D, wood, -(L / 2 - 0.08), 0.62, 0);
  for (const sz of [-1, 1])
    box(0.20, 1.42, 0.20, darkWood, -(L / 2 - 0.10), 0.71, sz * (D / 2 - 0.10));
  box(0.22, 0.15, D + 0.10, darkWood, -(L / 2 - 0.09), 1.32, 0);
  // Footboard (lower, at +X)
  box(0.15, 0.76, D, wood, L / 2 - 0.075, 0.38, 0);
  box(0.20, 0.13, D + 0.08, darkWood, L / 2 - 0.09, 0.80, 0);
  // Mattress + pillow
  box(L - 0.22, 0.24, D - 0.12, mattressMat, 0.02, 0.50, 0);   // top = BED.mattressTop
  // Pillow: soft rounded stack, top ~0.80 (head rests on it)
  const pillow = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), pillowMat);
  pillow.scale.set(0.82, 0.30, 1.0);
  pillow.position.set(BED.pillowX, 0.66, 0);
  g.add(pillow);
  // Blanket over the foot half: top panel + front drape + folded edge.
  // The boy lies under it (waist -> feet), head/torso out on the pillow.
  const blanket = new THREE.Group();
  const bLen = L / 2 - BED.blanketFromX + 0.02;
  const bCx = BED.blanketFromX + bLen / 2;
  const bBox = (sx, sy, sz, material, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material);
    m.position.set(x, y, z);
    blanket.add(m);
    return m;
  };
  bBox(bLen, 0.22, D - 0.02, blanketMat, bCx, 0.98, 0);            // top panel (over feet)
  bBox(bLen, 0.62, 0.08, blanketMat, bCx, 0.64, D / 2 - 0.02);     // front drape
  bBox(0.20, 0.18, D, foldMat, BED.blanketFromX + 0.06, 0.90, 0);  // folded edge
  g.add(blanket);
  g.userData.blanket = blanket;
  g.visible = false;
  return g;
}

// ---- Winter snow ground (FINAL 4) ----
// Soft realistic drifts along the screen bottom: an uneven bumpy
// surface (never a flat strip), blue-shadowed front face, half-buried
// drift mounds with real shading, and sparkle points. Visual only —
// it lives in the click-through overlay and never blocks clicks.
// Coordinates are workArea px, y from bottom. Rebuilt on resize.
export function snowTopY(x) {
  // FINAL 9: visible snow again (user: gayab mat karo), still slim
  return 12 + Math.sin(x * 0.011) * 2.6 + Math.sin(x * 0.0043 + 1.7) * 3.4
       + Math.sin(x * 0.027 + 0.6) * 1.2;
}
export function buildSnowGround(W) {
  const g = new THREE.Group();
  const step = 14;
  const x0 = -90, x1 = W + 90;   // FINAL 5: overshoot both edges, no gap
  const cols = Math.ceil((x1 - x0) / step) + 1;
  const rows = [0, 1, 2]; // top / mid / bottom
  const pos = [], col = [], idx = [];
  const cTop = new THREE.Color(0xffffff);
  const cMid = new THREE.Color(0xe3ecfa);
  const cBot = new THREE.Color(0xaec4e2);
  for (let i = 0; i < cols; i++) {
    const x = x0 + i * step;
    const top = snowTopY(x);
    const ys = [top, top - 15, -46];  // deep bottom: never a gap under the strip
    const cs = [cTop, cMid, cBot];
    for (let r = 0; r < 3; r++) {
      pos.push(x, ys[r], -44);
      col.push(cs[r].r, cs[r].g, cs[r].b);
    }
    if (i > 0) {
      const a = (i - 1) * 3, b = i * 3;
      for (let r = 0; r < 2; r++)
        idx.push(a + r, b + r, a + r + 1, b + r, b + r + 1, a + r + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const strip = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 0,
    transparent: false, opacity: 1
  }));
  strip.frustumCulled = false;
  g.add(strip);
  // Drift mounds: half-buried flattened spheres, shaded by the scene
  // lights so they read as soft snow piles, not flat shapes.
  const driftMat = new THREE.MeshStandardMaterial({ color: 0xf5f9ff, roughness: 0.96, transparent: false, opacity: 1 });
  const driftMat2 = new THREE.MeshStandardMaterial({ color: 0xe8f0fc, roughness: 0.96, transparent: false, opacity: 1 });
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let x = -40; x < W + 60; x += 55 + rand() * 90) {
    const r = 55 + rand() * 105;
    const mound = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 18),
      rand() < 0.5 ? driftMat : driftMat2);
    mound.scale.set(1, 0.12 + rand() * 0.07, 0.55);
    mound.position.set(x, -5 - rand() * 4, -40 - rand() * 8);
    mound.frustumCulled = false;
    g.add(mound);
  }
  // A few low front drifts for depth (below his feet, never hiding him).
  for (let x = 30; x < W; x += 260 + rand() * 260) {
    const r = 70 + rand() * 70;
    const mound = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), driftMat);
    mound.scale.set(1, 0.06, 0.5);
    mound.position.set(x, -20 - rand() * 5, 42);
    mound.frustumCulled = false;
    g.add(mound);
  }
  g.userData.sparkles = null;   // FINAL 29: white spots removed
  return g;
}
// Pressed footprint decal texture: soft blue-grey hollow with a bright
// rim on one side, like a boot print pressed into snow.
export function footprintTexture() {
  // FINAL 43: proper shoe print — sole + heel + tread lines pressed
  // into snow, blue-grey hollow with a bright rim.
  const cv = document.createElement('canvas');
  cv.width = 80; cv.height = 120;
  const g = cv.getContext('2d');
  const sole = () => { g.beginPath(); g.ellipse(40, 42, 24, 38, 0, 0, Math.PI * 2); };
  const heel = () => { g.beginPath(); g.ellipse(40, 98, 18, 15, 0, 0, Math.PI * 2); };
  for (const shape of [sole, heel]) {
    const grad = g.createRadialGradient(40, 55, 4, 40, 55, 46);
    grad.addColorStop(0, 'rgba(96,124,172,0.85)');
    grad.addColorStop(0.7, 'rgba(120,148,196,0.55)');
    grad.addColorStop(1, 'rgba(150,175,215,0)');
    g.fillStyle = grad; shape(); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 3;
    shape(); g.stroke();
  }
  g.strokeStyle = 'rgba(70,96,142,0.65)'; g.lineWidth = 3.4;   // tread
  for (let y = 18; y <= 66; y += 12) {
    g.beginPath(); g.moveTo(22, y); g.quadraticCurveTo(40, y + 6, 58, y); g.stroke();
  }
  g.beginPath(); g.moveTo(27, 98); g.lineTo(53, 98); g.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---- Falling snow (cold emote) ----
// Three layers of soft blurred flakes (radial-gradient sprite, varied
// sizes/speeds, gentle sideways drift) — natural snowfall, not cartoon
// dots. One Points draw per layer; positions update only while active.
function flakeTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  // FINAL 78: slate-blue edge so flakes stay visible on WHITE
  // backgrounds too (pure white snow vanished there), white core
  // keeps them bright on dark backgrounds.
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(240,248,255,0.9)');
  grad.addColorStop(0.78, 'rgba(140,175,215,0.55)');
  grad.addColorStop(1, 'rgba(110,150,200,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}
export function buildSnowfall() {
  const g = new THREE.Group();
  const tex = flakeTexture();
  const layers = [];
  const defs = [
    { n: 55, size: 4, speed: 34, opacity: 0.5 },
    { n: 45, size: 7, speed: 52, opacity: 0.72 },
    { n: 30, size: 11, speed: 74, opacity: 0.9 }
  ];
  for (const def of defs) {
    const pos = new Float32Array(def.n * 3);
    const phase = new Float32Array(def.n);
    for (let i = 0; i < def.n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 560;
      pos[i * 3 + 1] = Math.random() * 430;
      pos[i * 3 + 2] = 30 + Math.random() * 50;
      phase[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      map: tex, size: def.size, transparent: true, opacity: def.opacity,
      depthWrite: false, sizeAttenuation: false, color: 0xffffff
    }));
    points.frustumCulled = false;
    g.add(points);
    layers.push({ points, pos, phase, speed: def.speed });
  }
  g.visible = false;
  // Fall + sway around the boy; wrap inside a 560x430 box centred on him.
  g.userData.update = (dt, t) => {
    for (const layer of layers) {
      const { pos, phase, speed } = layer;
      for (let i = 0; i < phase.length; i++) {
        pos[i * 3 + 1] -= speed * dt * (0.8 + 0.4 * Math.sin(phase[i]));
        pos[i * 3] += Math.sin(t * 1.6 + phase[i]) * 17 * dt;
        if (pos[i * 3 + 1] < 0) { pos[i * 3 + 1] += 430; pos[i * 3] = (Math.random() - 0.5) * 560; }
        if (pos[i * 3] > 300) pos[i * 3] -= 600;
        if (pos[i * 3] < -300) pos[i * 3] += 600;
      }
      layer.points.geometry.attributes.position.needsUpdate = true;
    }
  };
  return g;
}

// ---- Full-screen snowfall (FINAL 5, Antigravity-style) ----
// Gentle snow across the whole display: 3 depth layers of soft
// blurred flakes, varied sizes/speeds, sideways sway + slow wind
// drift. Visual only (click-through overlay), one Points draw/layer.
export const SNOW_STYLES = {
  white:    { label: 'White Snow ❄️', colors: [0xffffff, 0xffffff, 0xffffff], tex: 'soft' },
  blue:     { label: 'Blue Shades 💙', colors: [0xbfe0ff, 0x8fc7ff, 0xe6f4ff], tex: 'soft' },
  pink:     { label: 'Pink Sakura 🌸', colors: [0xffd3e6, 0xffb7d5, 0xfff0f6], tex: 'petal' },
  gold:     { label: 'Golden ✨', colors: [0xffe9a8, 0xffd66e, 0xfff6d8], tex: 'star' },
  crystal:  { label: 'Crystal Flakes ❄', colors: [0xffffff, 0xffffff, 0xeaf7ff], tex: 'flake' }
};
function snowStyleTexture(kind) {
  if (kind === 'soft') return flakeTexture();
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  g.translate(32, 32);
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  if (kind === 'petal') {
    g.rotate(0.6);
    g.beginPath(); g.ellipse(0, 0, 13, 22, 0, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.beginPath(); g.ellipse(0, -20, 7, 9, 0, 0, Math.PI * 2); g.fill();
  } else if (kind === 'star') {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, r = i % 2 ? 8 : 26;
      g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath(); g.fill();
  } else { // crystal flake: 6 arms with branches
    // FINAL 78: draw a slate-blue outline pass first (thicker),
    // then the white core on top — visible on white AND dark.
    const drawFlake = (width, style) => {
      g.lineWidth = width; g.lineCap = 'round'; g.strokeStyle = style;
      for (let i = 0; i < 6; i++) {
        g.save(); g.rotate(i * Math.PI / 3);
        g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -26); g.stroke();
        for (const d of [12, 19]) {
          g.beginPath(); g.moveTo(0, -d); g.lineTo(-7, -d - 7);
          g.moveTo(0, -d); g.lineTo(7, -d - 7); g.stroke();
        }
        g.restore();
      }
    };
    drawFlake(6, 'rgba(95,140,190,0.85)');
    drawFlake(3, 'rgba(255,255,255,0.98)');
  }
  return new THREE.CanvasTexture(cv);
}
export function buildFullSnowfall(W, H, style = 'white') {
  const g = new THREE.Group();
  const st = SNOW_STYLES[style] || SNOW_STYLES.white;
  const tex = snowStyleTexture(st.tex);
  const softTex = flakeTexture();
  const layers = [];
  const area = Math.max(1, (W * H) / (1512 * 874));   // scale count to screen
  // FINAL 8: lighter snowfall, small flakes (screen stays clear).
  // Back layers = soft white balls; front layer = the style pattern,
  // kept small so the pattern reads without covering the screen.
  const defs = [
    { n: Math.round(85 * area), size: 3.5, speed: 24, opacity: 0.65, soft: true },
    { n: Math.round(60 * area), size: 5,   speed: 38, opacity: 0.8, soft: true },
    { n: Math.round(34 * area), size: 7.5, speed: 54, opacity: 1.0, soft: false }
  ];
  defs.forEach((def, li) => {
    const pos = new Float32Array(def.n * 3);
    const phase = new Float32Array(def.n);
    for (let i = 0; i < def.n; i++) {
      pos[i * 3] = Math.random() * (W + 120) - 60;
      pos[i * 3 + 1] = Math.random() * (H + 60);
      pos[i * 3 + 2] = 20 + Math.random() * 60;
      phase[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      map: def.soft ? softTex : tex,
      size: def.size * (!def.soft && st.tex !== 'soft' ? 1.55 : 1), transparent: true,
      opacity: def.opacity, depthWrite: false, sizeAttenuation: false,
      color: def.soft ? 0xffffff : st.colors[li % st.colors.length]
    }));
    points.frustumCulled = false;
    g.add(points);
    layers.push({ points, pos, phase, speed: def.speed });
  });
  g.userData.update = (dt, t) => {
    const wind = Math.sin(t * 0.13) * 9;               // slow wind wander
    for (const layer of layers) {
      const { pos, phase, speed } = layer;
      for (let i = 0; i < phase.length; i++) {
        pos[i * 3 + 1] -= speed * dt * (0.75 + 0.5 * Math.sin(phase[i] * 3.1));
        pos[i * 3] += (Math.sin(t * 1.3 + phase[i]) * 15 + wind) * dt;
        if (pos[i * 3 + 1] < -12) { pos[i * 3 + 1] = H + 24; pos[i * 3] = Math.random() * (W + 120) - 60; }
        if (pos[i * 3] > W + 70) pos[i * 3] -= W + 140;
        if (pos[i * 3] < -70) pos[i * 3] += W + 140;
      }
      layer.points.geometry.attributes.position.needsUpdate = true;
    }
  };
  return g;
}

// ---- Tiny Santa sleigh flyby (FINAL 10 shapes; FINAL 84 GLB set) ----
// FINAL 84: real HY3D models (Santa + reindeer x4 + sleigh, separate
// pieces) replace the shapes below; shapes stay only as a loading /
// load-failure fallback so Santa is never invisible. Built facing +X
// (travel direction); renderer flips scale.x for right-to-left passes.
function buildSantaShapes() {
  const g = new THREE.Group();
  const red = mat(0xc1272d, 0.8), white = mat(0xffffff, 0.9),
    skin = mat(0xffd9b8, 0.9), brown = mat(0x9a6a3c, 0.9),
    tan = mat(0xc9a06b, 0.9), dark = mat(0x5f3d1e, 0.9),
    gold = mat(0xf2c14e, 0.5), green = mat(0x2e8b57, 0.85),
    pink = mat(0xf2a7c3, 0.85), blue = mat(0x4a7fc9, 0.85);
  const sph = (parent, r, m, x, y, z, sx=1, sy=1, sz=1) => {
    const o = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), m);
    o.position.set(x, y, z); o.scale.set(sx, sy, sz); parent.add(o); return o;
  };
  const box = (parent, sx, sy, sz, m, x, y, z) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m);
    o.position.set(x, y, z); parent.add(o); return o;
  };
  const allLegs = [];
  // One reindeer, facing +X, big branching antlers (barasingha style)
  function reindeer(lead) {
    const d = new THREE.Group();
    sph(d, 0.16, brown, 0, 0.05, 0, 1.5, 1, 0.9);                 // body
    sph(d, 0.13, brown, 0.27, 0.22, 0);                           // head
    sph(d, 0.07, tan, 0.35, 0.15, 0, 1.2, 0.8, 0.9);              // muzzle
    sph(d, 0.045, lead ? red : dark, 0.42, 0.17, 0);              // nose (lead = red)
    for (const sz of [-1, 1]) {
      sph(d, 0.02, dark, 0.31, 0.25, sz * 0.07);                  // eyes
      sph(d, 0.045, brown, 0.21, 0.33, sz * 0.11, 1, 0.6, 0.5);   // ears
      sph(d, 0.04, gold, 0.07, -0.06, sz * 0.10);                 // bells
      // Antler: main beam curving up-back + 3 tines each side
      const beam = box(d, 0.025, 0.34, 0.025, dark, 0.20, 0.48, sz * 0.07);
      beam.rotation.z = 0.42; beam.rotation.x = sz * 0.22;
      const tines = [[0.30, 0.42, 0.9], [0.24, 0.55, 0.55], [0.16, 0.66, 0.25]];
      for (const [tx, ty, rz] of tines) {
        const tine = box(d, 0.02, 0.16, 0.02, dark, tx, ty, sz * 0.10);
        tine.rotation.z = rz; tine.rotation.x = sz * 0.35;
      }
    }
    box(d, 0.20, 0.04, 0.24, red, 0, 0.17, 0);                    // saddle blanket
    box(d, 0.20, 0.02, 0.26, gold, 0, 0.145, 0);
    sph(d, 0.05, white, -0.25, 0.10, 0);                          // tail
    for (const [lx, lz] of [[0.14, 0.085], [0.14, -0.085], [-0.14, 0.085], [-0.14, -0.085]]) {
      const leg = new THREE.Group();
      leg.position.set(lx, -0.10, lz);
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.13, 4, 10), brown);
      upper.position.y = -0.08; leg.add(upper);
      const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.11, 4, 10), tan);
      lower.position.set(0.015, -0.22, 0); lower.rotation.z = 0.12; leg.add(lower);
      const hoof = box(leg, 0.055, 0.035, 0.045, dark, 0.03, -0.31, 0);
      d.add(leg);
      allLegs.push(leg);
    }
    return d;
  }
  // Four reindeer: two pairs, one pair behind the other, slight offsets
  const deerPos = [
    { x: 1.95, y: 0.06, z: 0.30, lead: true }, { x: 1.82, y: -0.04, z: -0.30, lead: false },
    { x: 1.12, y: -0.03, z: 0.31, lead: false }, { x: 0.99, y: 0.05, z: -0.31, lead: false }
  ];
  for (const p of deerPos) {
    const d = reindeer(p.lead);
    d.position.set(p.x, p.y, p.z);
    g.add(d);
  }
  // Harness straps: pairs linked, back pair to sleigh
  for (const sz of [-1, 1]) {
    const s1 = box(g, 0.85, 0.018, 0.018, red, 1.48, 0.02, sz * 0.30);
    s1.rotation.z = 0.03;
    const s2 = box(g, 1.15, 0.018, 0.018, red, 0.45, 0.02, sz * 0.20);
    s2.rotation.z = 0.04;
  }
  // Sleigh: red body, curved front, gold runners
  box(g, 0.55, 0.20, 0.34, red, -0.38, 0.02, 0);
  const curl = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.035, 8, 14, Math.PI * 1.2), red);
  curl.position.set(-0.08, 0.06, 0); curl.rotation.y = Math.PI / 2; curl.rotation.z = 0.4;
  g.add(curl);
  box(g, 0.60, 0.05, 0.38, white, -0.38, 0.14, 0);                // snowy rim
  for (const sz of [-1, 1]) {
    box(g, 0.72, 0.03, 0.03, gold, -0.36, -0.20, sz * 0.14);
    box(g, 0.03, 0.12, 0.03, gold, -0.60, -0.13, sz * 0.14);
    box(g, 0.03, 0.12, 0.03, gold, -0.14, -0.13, sz * 0.14);
  }
  // Big gift sack behind Santa + colourful gift boxes spilling out
  sph(g, 0.20, mat(0x8a5a30, 0.95), -0.62, 0.30, 0, 1, 1.1, 0.95); // sack
  const gift = (m, x, y, z, s2, rz) => {
    const b = box(g, s2, s2, s2, m, x, y, z); b.rotation.z = rz;
    const r1 = box(g, s2 + 0.01, s2 * 0.28, s2 * 0.28, gold, x, y, z); r1.rotation.z = rz;
  };
  gift(green, -0.66, 0.52, 0.07, 0.15, 0.3);
  gift(pink, -0.55, 0.55, -0.08, 0.13, -0.25);
  gift(blue, -0.72, 0.44, -0.02, 0.12, 0.5);
  gift(red, -0.50, 0.46, 0.10, 0.11, -0.4);
  // Santa: round belly, belt, head, big beard, hat, scarf, waving arm
  sph(g, 0.185, red, -0.30, 0.24, 0, 1, 1.08, 0.98);
  box(g, 0.30, 0.07, 0.30, dark, -0.30, 0.16, 0);                 // belt
  box(g, 0.06, 0.09, 0.12, gold, -0.14, 0.16, 0);                 // buckle
  box(g, 0.05, 0.20, 0.05, white, -0.15, 0.24, 0);                // coat trim
  sph(g, 0.105, skin, -0.30, 0.48, 0);
  sph(g, 0.11, white, -0.23, 0.38, 0, 0.85, 1.35, 1.0);           // big beard
  sph(g, 0.03, pink, -0.19, 0.48, 0);                             // nose
  sph(g, 0.02, dark, -0.21, 0.52, 0.045); sph(g, 0.02, dark, -0.21, 0.52, -0.045);
  sph(g, 0.035, pink, -0.21, 0.46, 0.07); sph(g, 0.035, pink, -0.21, 0.46, -0.07);
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 14), red);
  hat.position.set(-0.33, 0.62, 0); hat.rotation.z = 0.35; g.add(hat);
  sph(g, 0.04, white, -0.41, 0.70, 0);                            // pompom
  const brim = new THREE.Mesh(new THREE.TorusGeometry(0.10, 0.03, 8, 16), white);
  brim.position.set(-0.30, 0.55, 0); brim.rotation.x = Math.PI / 2; g.add(brim);
  const scarf = box(g, 0.34, 0.05, 0.10, green, -0.52, 0.44, 0);
  scarf.geometry.translate(-0.14, 0, 0);
  const arm = box(g, 0.05, 0.22, 0.05, red, -0.30, 0.36, 0.17);
  arm.geometry.translate(0, 0.09, 0);
  const mitten = sph(g, 0.04, white, -0.30, 0.58, 0.20);
  g.userData.update = (t) => {
    allLegs.forEach((leg, i) => {
      const deer = Math.floor(i / 4), legIn = i % 4;
      const diag = (legIn === 0 || legIn === 3) ? 0 : Math.PI;   // diagonal pairs
      leg.rotation.z = Math.sin(t * 6.2 + diag + deer * 0.9) * 0.42;
    });
    arm.rotation.x = -2.4 + Math.sin(t * 5) * 0.35;               // waving
    mitten.position.set(-0.30, 0.56 + Math.sin(t * 5) * 0.03, 0.20 + Math.cos(t * 5) * 0.02);
    scarf.rotation.z = 0.25 + Math.sin(t * 6) * 0.18;             // scarf flutter
  };
  g.traverse((o) => { if (o.material) o.material.side = THREE.DoubleSide; });
  g.visible = false;
  return g;
}

// FINAL 84: load one HY3D prop model (santa/reindeer/sleigh), matte
// baked-colour material only (same finish as boy/girl), wrapped so
// its base sits at y=0 and x/z are centred. Returns { group, size }.
async function loadPropModel(kind) {
  const buffer = await loadModelBytes(kind);
  const gltf = await new Promise((resolve, reject) => {
    new GLTFLoader().parse(buffer, '', resolve, reject);
  });
  const model = gltf.scene;
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    const m = o.material;
    o.material = new THREE.MeshStandardMaterial({
      map: m?.map || null, roughness: 1, metalness: 0,
      envMapIntensity: 0, side: THREE.FrontSide,
      color: new THREE.Color(0xffffff)
    });
    if (o.material.map) o.material.map.anisotropy = 8;
    // FINAL 82 protection: gltfpack-quantized attributes are Uint16;
    // convert to Float32 so nothing truncates/collapses downstream.
    const geo = o.geometry;
    for (const name of ['position', 'normal', 'uv']) {
      const attr = geo.attributes[name];
      if (!attr || attr.array instanceof Float32Array) continue;
      const out = new Float32Array(attr.count * attr.itemSize);
      for (let i = 0; i < attr.count; i++) {
        out[i * attr.itemSize] = attr.getX(i);
        if (attr.itemSize > 1) out[i * attr.itemSize + 1] = attr.getY(i);
        if (attr.itemSize > 2) out[i * attr.itemSize + 2] = attr.getZ(i);
      }
      geo.setAttribute(name, new THREE.BufferAttribute(out, attr.itemSize));
    }
  });
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  const group = new THREE.Group();
  group.add(model);
  return { group, size };
}

// FINAL 84 Santa set: Santa seated in the sleigh (gift sack behind
// him, part of the sleigh model), 4 reindeer (one model cloned) in
// two staggered pairs ahead, red harness straps. Facing +X: sleigh
// model already faces +X, reindeer model faces -X so it is turned
// PI, Santa faces the viewer turned slightly toward travel.
// Models are static single meshes: animation is whole-body bob/pitch
// per reindeer with phase offsets + Santa gentle sway — no fake leg
// articulation. Total rig ~3.1 units wide, base at y=-0.35, matching
// the old shapes rig so renderer scale/landing maths stays valid.
export function buildSanta() {
  const g = new THREE.Group();
  const fallback = buildSantaShapes();
  fallback.visible = true;
  g.add(fallback);
  let loaded = false;
  const deer = [];
  let santaPart = null, sleighPart = null;
  g.userData.update = (t) => {
    if (!loaded) { fallback.userData.update(t); return; }
    deer.forEach((d, i) => {
      d.obj.position.y = d.baseY + Math.sin(t * 6.2 + d.phase) * 0.035;
      d.obj.rotation.z = Math.sin(t * 6.2 + d.phase + 0.6) * 0.055;
    });
    if (santaPart) {
      santaPart.position.y = -0.04 + Math.sin(t * 3.1) * 0.015;
      santaPart.rotation.z = Math.sin(t * 2.2) * 0.045;   // gentle wave sway
    }
    if (sleighPart) sleighPart.position.y = -0.35 + Math.sin(t * 3.1 + 0.4) * 0.012;
  };
  Promise.all([loadPropModel('santa'), loadPropModel('reindeer'), loadPropModel('sleigh')])
    .then(([santaM, deerM, sleighM]) => {
      const rig = new THREE.Group();
      // Sleigh: 1.25 units long, runners on the rig base line.
      sleighPart = sleighM.group;
      sleighPart.scale.setScalar(1.25 / sleighM.size.x);
      sleighPart.position.set(-0.95, -0.35, 0);
      rig.add(sleighPart);
      // Santa: 0.68 tall, seated on the sleigh seat, sack behind.
      santaPart = santaM.group;
      santaPart.scale.setScalar(0.68 / santaM.size.y);
      santaPart.position.set(-0.88, -0.04, 0.06);
      santaPart.rotation.y = 0.32;
      rig.add(santaPart);
      // Reindeer: 0.78 long each, two staggered pairs ahead.
      const deerScale = 0.78 / deerM.size.x;
      const spots = [
        { x: 0.20, y: -0.35, z: 0.30 }, { x: 0.06, y: -0.31, z: -0.30 },
        { x: 1.02, y: -0.35, z: 0.30 }, { x: 0.88, y: -0.31, z: -0.30 }
      ];
      spots.forEach((p, i) => {
        const d = deerM.group.clone(true);
        d.scale.setScalar(deerScale);
        d.rotation.y = Math.PI;                 // model faces -X
        d.position.set(p.x, p.y, p.z);
        rig.add(d);
        deer.push({ obj: d, baseY: p.y, phase: i * 1.7 });
      });
      // Harness straps: sleigh front -> back pair -> front pair.
      const strapMat = mat(0xc1272d, 0.8);
      for (const sz of [-1, 1]) {
        const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.016, 0.016), strapMat);
        s1.position.set(-0.12, 0.02, sz * 0.26); s1.rotation.y = sz * 0.10;
        rig.add(s1);
        const s2 = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.016, 0.016), strapMat);
        s2.position.set(0.55, 0.02, sz * 0.30);
        rig.add(s2);
      }
      g.remove(fallback);
      g.add(rig);
      loaded = true;
      console.log('[Black Boy] Santa GLB set loaded (FINAL 84)');
    })
    .catch((err) => {
      console.error('[Black Boy] Santa GLB load failed, shapes fallback stays:', err);
    });
  g.visible = false;
  return g;
}

// ---- Decorated Christmas tree (FINAL 18) ----
// Layered green cones with snow tips, colourful baubles, warm string
// lights (twinkle via userData.update), golden star, gift boxes at
// the base. Height ~2.2 units; renderer scales/places a small grove
// in both bottom corners, behind the character.
export function buildChristmasTree(seed = 1) {
  // FINAL 23: 2D image tree (Harsh: image lagao, 3D mat banao).
  // Transparent PNG sprite, slight see-through so work behind shows.
  const g = new THREE.Group();
  const tex = new THREE.TextureLoader().load('../assets/tree.png');
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0.92, depthWrite: false
  }));
  sprite.scale.set(1.45, 2.12, 1);          // tree.png aspect 439x640
  sprite.position.y = 1.06;
  g.add(sprite);
  g.userData.update = () => {};
  return g;
}

export function buildSnowman() {
  // FINAL 46: 2D image snowman (Harsh: sundar image lagao).
  const g = new THREE.Group();
  const tex = new THREE.TextureLoader().load('../assets/snowman.png');
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0.96, depthWrite: false
  }));
  sprite.scale.set(0.84, 1.0, 1);           // snowman.png aspect 360x428
  sprite.position.y = 0.5;
  g.add(sprite);
  g.userData.update = () => {};
  return g;
}

export function buildKid(n) {
  // FINAL 52: small real-looking kid image sprite (distant = tiny).
  const g = new THREE.Group();
  const tex = new THREE.TextureLoader().load(`../assets/kid${n}.png`);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0.97, depthWrite: false
  }));
  sprite.scale.set(0.68, 1.0, 1);
  sprite.position.y = 0.5;
  g.add(sprite);
  g.userData.sprite = sprite;
  return g;
}

export function buildHouse() {
  // FINAL 53: small beautiful house image (chimney smoke in renderer).
  const g = new THREE.Group();
  const tex = new THREE.TextureLoader().load('../assets/house.png');
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0.55, depthWrite: false
  }));
  sprite.scale.set(1.23, 1.0, 1);           // house.png aspect 518x420
  sprite.position.y = 0.5;
  g.add(sprite);
  return g;
}

export function buildAunty() {
  const g = new THREE.Group();
  const tex = new THREE.TextureLoader().load('../assets/aunty.png');
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0.98, depthWrite: false
  }));
  sprite.scale.set(0.63, 1.0, 1);           // aunty.png aspect 290x460
  sprite.position.y = 0.5;
  g.add(sprite);
  return g;
}
