// Minecraft-style bed sleep sequence geometry (pure, shared by the
// renderer, tests and the preview so what is previewed is what ships).
//
// The boy walks to the nearer side corner, a blocky voxel bed appears
// there (wooden frame, red blanket, white pillow — original blocky
// design), he lies on his side with his face turned away and his BACK
// toward the camera, blanket over his lower body, Zzz bubbles and a
// gentle breathing bob. After a while he wakes with a stretch/yawn,
// hops down, the bed disappears and he resumes walking. Clicking him
// (or the bed) while he sleeps wakes him.
//
// Bed local space (character units, headboard at -X, foot at +X):
//   length 3.0, depth 1.3, mattress top ~0.62, pillow at the head end,
//   blanket over the foot ~55%. The boy is 2.35 units tall, so lying
//   with his feet at x=+1.25 puts his head at x=-1.10, on the pillow,
//   and his waist near x=+0.1, right where the blanket starts.
export const BED = {
  length: 3.0,          // units, headboard -> footboard
  depth: 1.3,
  frameH: 0.34,         // wooden frame top
  mattressTop: 0.62,    // top of the white mattress
  pillowX: -1.08,       // pillow centre (head rests here)
  blanketFromX: -0.55,  // blanket covers chest -> well past the feet (FINAL 7)
  feetX: 0.82,          // feet deep inside blanket, clear of footboard
  lieLift: 0.34         // root height: head rests ON pillow, not sunk in
};
export const SLEEP_DUR = Infinity; // FINAL 5: sleeps until clicked (no auto-wake)
export const CLIMB_DUR = 1.0;     // hop + rotate into bed
export const WAKE_DUR = 2.4;      // sit up + stretch/yawn, then hop down
export const COLD_DUR = 4.6;      // shiver emote length

export const SLEEP_MODES = ['toBed', 'climbBed', 'sleepBed', 'wakeBed'];
export function isSleepMode(mode) { return SLEEP_MODES.includes(mode); }

// Plan the bed in the nearer corner. x = boy centre px, W = workArea
// width px, unitPx = px per character unit, floor = px above bottom.
// side: -1 = bed in the left corner (headboard left, head left,
// feet toward centre), +1 = right corner (mirrored).
export function planSleep(x, W, unitPx, floor) {
  const side = x < W / 2 ? -1 : 1;
  const halfLen = (BED.length / 2) * unitPx;
  const margin = 16;
  const bedCx = side < 0 ? margin + halfLen : W - margin - halfLen;
  const bedY = floor - 6;                       // legs sink into the snow
  const mattressY = bedY + BED.mattressTop * unitPx;
  return {
    side,
    bedCx,
    bedY,
    mattressY,
    bedLeft: bedCx - halfLen,
    bedRight: bedCx + halfLen,
    // Standing spot in front of the bed where he climbs in.
    standX: bedCx,
    // Lying root (feet) position; head lands on the pillow.
    feetX: bedCx - side * BED.feetX * unitPx,
    headX: bedCx + side * Math.abs(BED.pillowX) * unitPx,
    lieY: mattressY + BED.lieLift * unitPx,
    // Sitting spot on the bed edge for the wake-up stretch.
    sitX: bedCx + side * 0.72 * unitPx, // head end, clear of blanket
    sitY: mattressY
  };
}

// Lying orientation: face turned away, BACK toward the camera, body
// along the bed. Returned as { y, z } Euler angles composed as
// q = qY(y) * qZ(z) in the renderer. Head toward the headboard:
// left corner -> head left, right corner -> head right. In both cases
// the local front (+Z) ends up pointing away from the camera (-Z),
// so we see his back and the back of his hair, never his face.
export function sleepAngles(side) {
  return { y: Math.PI, z: side < 0 ? -Math.PI / 2 : Math.PI / 2 };
}

// Click zone for the bed (workArea coords, y from top). Reported to
// main ONLY while he is actually sleeping, so the bed blocks clicks
// only then; the rest of the time clicks there pass through.
export function bedZone(plan, screenH, unitPx) {
  return {
    cx: plan.bedCx,
    cy: screenH - (plan.bedY + 0.55 * unitPx),
    rx: (BED.length / 2) * unitPx,
    ry: 0.62 * unitPx
  };
}
// Point-in-bed test for wake-on-click (tight to the bed bounds).
export function overBed(mx, my, plan, screenH, unitPx) {
  const z = bedZone(plan, screenH, unitPx);
  const dx = (mx - z.cx) / z.rx, dy = (my - z.cy) / z.ry;
  return dx * dx + dy * dy < 1;
}

// Sleeping pose (rig fields): curled on his side, knees bent, arms
// tucked in front of his chest, head settled into the pillow.
export const SLEEP_POSE = {
  legL: 0.10, kneeL: 0.30, legR: 0.03, kneeR: 0.18,
  raiseL: 0.0, raiseR: 0.0, armL: 0.06, armR: 0.04,
  elbowL: 0.35, elbowR: 0.28, spineLean: 0.04,
  headPitch: 0.05, headRoll: 0.03, squashY: 1, squashX: 1
};
// Wake stretch: sitting on the bed edge, both arms overhead, yawn.
export const STRETCH_POSE = {
  sit: 0.95, kneeL: 0.16, kneeR: 0.16,
  raiseL: 0.92, raiseR: 0.92, armL: -0.1, armR: -0.1,
  elbowL: 0.25, elbowR: 0.25, spineLean: -0.08,
  headPitch: -0.22, squashY: 1.04, squashX: 0.98
};
// Cold shiver: arms crossed tight, rubbing his own arms, head down.
export function coldPose(t) {
  const rub = Math.sin(t * 16);
  return {
    raiseL: 0.02 + rub * 0.03, raiseR: 0.02 - rub * 0.03,
    armL: 0.50, armR: 0.50,
    elbowL: 1.70 + rub * 0.18, elbowR: 1.70 - rub * 0.18,
    elbowSideL: -1.05 + rub * 0.12, elbowSideR: -1.05 + rub * 0.12,
    spineLean: 0.16, headPitch: 0.24, headRoll: Math.sin(t * 22) * 0.03,
    leanZ: Math.sin(t * 24) * 0.022, drop: 0.05,
    kneeL: 0.22, kneeR: 0.22, legL: 0.05, legR: -0.05,
    squashY: 0.97, squashX: 1.02
  };
}
