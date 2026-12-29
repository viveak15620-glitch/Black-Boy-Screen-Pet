// Pure interaction logic (no DOM/Electron), unit-tested headlessly in
// test-interaction.mjs: tray-action -> mode mapping, drag/click state
// machine, hover hit-testing, and a mode watchdog so the pet can never
// get silently stuck in a dead state (the v4 "nothing works" report).

// Tray menu action -> behaviour mode it must start. Size/FPS/sleep/pause/
// debug are settings, not modes, so they map to null.
export const ACTION_MODES = {
  wave: 'wave',
  dance: 'dance',
  table: 'toTable',
  boo: 'booRun',
  hammer: 'toHammer',
  spider: 'toSpider',
  girlfriend: 'ask',
  cold: 'cold',
  size: null,
  fps: null,
  sleepToggle: null,
  pause: null,
  debug: null,
  clickThrough: null,
  dragMode: null
};
export function actionMode(action) {
  return Object.prototype.hasOwnProperty.call(ACTION_MODES, action)
    ? ACTION_MODES[action] : undefined;
}

// Ellipse hit test in screen px.
export function overEllipse(mx, my, cx, cy, rx, ry) {
  const dx = (mx - cx) / rx, dy = (my - cy) / ry;
  return dx * dx + dy * dy < 1;
}

// Watchdog: maximum seconds a mode may run before we force-reset to
// idle. Generous (a cross-screen walk is slow) but finite, so a missed
// transition can never freeze emotes/actions forever. idle/sleep/drag
// are user-controlled and exempt (drag ends via the buttons check).
export const MODE_MAX = {
  walk: 45, depth: 8, pet: 4, wave: 5, dance: 7,
  toTable: 45, tableSit: 14, hopDown: 6, fall: 6, sitDizzy: 5, standUp: 4,
  booRun: 4, booHide: 4, booReturn: 4, bored: 8, angry: 8,
  toHammer: 30, hammer: 8, toSpider: 30, spiderClimb: 12,
  spiderHang: 10, spiderDrop: 6, ask: 13, fetchGirl: 15,
  coupleWalk: 45, coupleStand: 9, propose: 9, hugSpin: 8, girlLeave: 9, drag: 15,
  toBed: 45, climbBed: 4, wakeBed: 6, cold: 8 // sleepBed: no cap (FINAL 5, click to wake)
};
export function modeExpired(mode, modeT) {
  const max = MODE_MAX[mode];
  return max != null && modeT > max;
}

// ---- Click-through arming (v6 drag fix) ----
// The renderer reports generous ellipse zones around each character;
// the MAIN process polls the global cursor (screen.getCursorScreenPoint)
// and decides ignore/armed from that — no dependence on forwarded
// mousemove events, which never fire when the character walks under a
// stationary cursor or the user clicks fast, so the mousedown used to
// pass straight through to the app below and drag never started.
// Hysteresis: arm inside the zone, disarm only well outside it, so the
// toggle cannot flicker at the boundary mid-click.
export function zoneFor(cx, cy, h, scale = 1.9) {
  return { cx, cy, rx: h * 0.46 * scale, ry: h * 0.57 * scale };
}
export function cursorInZones(x, y, zones, grow = 1) {
  return zones.some(z => overEllipse(x, y, z.cx, z.cy, z.rx * grow, z.ry * grow));
}
// Returns the next `ignore` value for setIgnoreMouseEvents.
export function nextIgnoreState(prevIgnore, x, y, zones, dragging) {
  if (dragging) return false;                       // never drop a live drag
  if (!zones.length) return true;
  if (prevIgnore) return !cursorInZones(x, y, zones, 1);      // arm on entry
  return !cursorInZones(x, y, zones, 1.18);                   // disarm only outside
}

// Click-vs-drag tracker. down() on the character, move() with the live
// buttons bitmask, up() on release. If a mouseup is ever missed (click
// released while the overlay was click-through), move() with buttons===0
// finishes the gesture instead of leaving the pet stuck in drag mode.
export function createDragTracker(threshold = 5) {
  let down = null, dragging = false;
  return {
    get active() { return !!down; },
    get dragging() { return dragging; },
    get who() { return down?.who ?? null; },
    down(x, y, who) { down = { x, y, who }; dragging = false; },
    // Returns 'drag-start' | 'dragging' | 'released' | 'none'.
    // 'released' means the button vanished mid-gesture: caller should
    // treat it exactly like up() (drop if dragging, click otherwise).
    move(x, y, buttons) {
      if (!down) return 'none';
      if (buttons === 0) return 'released';
      if (!dragging && Math.hypot(x - down.x, y - down.y) > threshold) {
        dragging = true;
        return 'drag-start';
      }
      return dragging ? 'dragging' : 'none';
    },
    // Returns 'click' | 'drop' | 'none' and resets.
    up() {
      if (!down) return 'none';
      const result = dragging ? 'drop' : 'click';
      down = null; dragging = false;
      return result;
    },
    cancel() { down = null; dragging = false; }
  };
}

// FINAL: full-screen transparent overlay. The window ignores mouse
// events (clicks pass through to apps below) except while the cursor
// is over a character zone. computeIgnore is the single decision used
// by the main-process cursor poll; tray toggles feed in as flags:
//   clickThrough OFF -> never ignore (emergency recovery; the whole
//     overlay receives clicks until toggled back on)
//   dragMode ON -> zones grow 3.6x (giant grab zone, easy dragging)
//   dragging -> never ignore, wherever the cursor goes
// Hysteresis via nextIgnoreState stops boundary flicker mid-click.
export function computeIgnore({ clickThrough, dragMode, dragging, prevIgnore, cursor, zones }) {
  if (!clickThrough) return false;
  if (dragging) return false;
  const grow = dragMode ? 3.6 : 1; // opt-in giant zone (default zone is body-tight)
  const scaled = grow === 1 ? zones
    : zones.map(z => ({ cx: z.cx, cy: z.cy, rx: z.rx * grow, ry: z.ry * grow }));
  return nextIgnoreState(prevIgnore, cursor.x, cursor.y, scaled, false);
}

// Character arm zone (workArea coords, y from top): the ellipse main
// uses to arm click-through. FINAL 4 click fix: this used to be a
// 1.9x ellipse (~147px half-width), so clicks well BESIDE him were
// consumed by the overlay and triggered a pet reaction. Now the arm
// zone hugs his body with only a small margin (~57px half-width at
// medium size): the cursor poll arms as the cursor reaches him, and
// clicks a little away pass straight through to the app below with
// no pet response. Drag Mode (tray) still grows it 2.2x on demand.
export function characterZone(cx, feetY, screenH, h) {
  return { cx, cy: screenH - (feetY + h * 0.52), rx: h * 0.34, ry: h * 0.55 };
}
// Pet-click hit test: ONLY his actual body (small margin). A click
// that lands beside him must not pet him, even if the window happened
// to be armed. Body half-width is ~34px at medium size; this ellipse
// is ~50px, so a click 30px beside his body misses and passes.
export function bodyHit(mx, my, cx, feetY, screenH, h) {
  return overEllipse(mx, my, cx, screenH - (feetY + h * 0.52), h * 0.30, h * 0.52);
}

// ---- Self-healing (FINAL 2 freeze/disappear) ----
// If no frame has run for >2s while not deliberately paused, the
// renderer is stalled (rAF throttled by occlusion, context loss,
// missed resume) and must reset itself to idle instead of freezing.
export function stallExpired(lastFrameAt, now, paused) {
  return !paused && now - lastFrameAt > 2;
}
// A pause from lock/sleep must never stick forever if the unlock /
// resume event is missed: it expires on its own.
export const PAUSE_MAX_S = 120;
export function pauseExpired(pausedSince, now) {
  return pausedSince != null && now - pausedSince > PAUSE_MAX_S;
}

// Pure walk step (renderer wraps it with live unitPx). Returns true
// when arrived. Shared so the couple sequence can be simulated
// headlessly exactly as it runs on screen.
export function walkStep(state, targetX, speed, dt, unitPx) {
  const dx = targetX - state.x;
  const dist = Math.abs(dx);
  if (dist < 4) { state.amt = 0; state.gaitAmt = 0; return true; }
  state.dir = dx > 0 ? 1 : -1;
  state.amt = Math.min(1, (state.amt || 0) + dt * 2.6);
  const easeOut = dist < 70 ? 0.35 + dist / 105 : 1;
  const step = Math.min(dist, speed * dt * state.amt * easeOut);
  state.x += state.dir * step;
  state.gaitAmt = Math.min(1, step / Math.max(1, speed * dt) * 1.6);
  state.phase += (step / (unitPx * 0.72 * (state.strideFactor || 1))) * Math.PI;
  return false;
}
