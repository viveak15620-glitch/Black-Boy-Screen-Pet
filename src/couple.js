// Couple sequence geometry (pure, shared by renderer, tests, preview).
//
// FINAL 2 root-cause fixes:
// 1. Arms at 180 degrees: hand-hold used raise 0.48, but in rig.js
//    raise 0.5 IS the T-pose (arm horizontal). Holding hands is a
//    down-and-out diagonal: raise ~0.29, hand at hip height.
// 2. Spinning / crossing through each other: the boy fetches the girl
//    from whichever screen edge is nearest, so their left/right order
//    on return depends on that edge. The old targets always put the
//    boy left / girl right, so when he fetched her from the right
//    they crossed through each other with opposite facing, and the
//    hug oscillated facing +/-1.4 rad (spinning front-back). Now the
//    side assignment follows the fetch edge: whoever is on the left
//    stays on the left, both walk the same direction, inner arms hold.
// 3. Proposal kneel solved against the real rig lengths (boy hipY
//    0.799, thigh 0.353, shin-to-foot 0.45): with drop 0.42 the back
//    knee sits ON the ground, front foot plants flat with a near-
//    vertical shin, torso upright. Old pose floated the back knee
//    0.10 above ground and pushed the front foot below the floor.

export const COUPLE_HALF_SPACING_PX = 44;   // centres 88px apart: hands meet
export const HAND_HOLD_RAISE = 0.31;        // down-out diagonal, NOT T-pose
export const HAND_HOLD_ELBOW = 0.25;

// exitDir: +1 = boy ran off the right edge to fetch her, -1 = left edge.
// Returns who stands where for the whole sequence. boySide/girlSide are
// -1 (left) / +1 (right); inner arms are the ones facing each other.
export function couplePlan(exitDir) {
  const boySide = exitDir >= 0 ? 1 : -1;
  const girlSide = -boySide;
  return {
    exitDir: boySide,
    boySide,
    girlSide,
    walkDir: -boySide,                       // both walk back toward centre
    boyInner: boySide < 0 ? 'L' : 'R',       // arm toward the girl
    girlInner: girlSide < 0 ? 'L' : 'R',     // arm toward the boy
    boyOuter: boySide < 0 ? 'R' : 'L',
    girlOuter: girlSide < 0 ? 'R' : 'L',
    boyOffsetPx: boySide * COUPLE_HALF_SPACING_PX,
    girlOffsetPx: girlSide * COUPLE_HALF_SPACING_PX,
    // Facing each other: boy on the left turns right (+), and vice versa.
    boyFaceY: -boySide * 0.45,
    girlFaceY: -girlSide * 0.45
  };
}

// Set the inner arm of a pose to the hand-hold diagonal.
export function handHold(p, inner, raise = HAND_HOLD_RAISE) {
  p['raise' + inner] = raise;
  p['elbow' + inner] = HAND_HOLD_ELBOW;
  p['arm' + inner] = 0.34;   // FINAL 30: reach toward her hand
  p['elbowSide' + inner] = 0;
  p['twist' + inner] = 0;
  return p;
}

// One-knee proposal, solved on the rig (see header). Front leg (L)
// thigh forward, shin near-vertical, foot flat on the floor; back leg
// (R) knee on the ground, shin trailing along the floor, toes back.
export const PROPOSE_POSE = {
  legL: 1.62, kneeL: 1.52,
  legR: -0.05, kneeR: 1.78,
  drop: 0.42, spineLean: 0.06, headPitch: -0.12,
  squashY: 1, squashX: 1
};
// Rose offered with the INNER arm (toward her), forward and up.
export const ROSE_ARM = { raise: 0.3, arm: 0.78, elbow: 0.42 };
export function roseArm(p, inner, outer) {
  p['raise' + inner] = ROSE_ARM.raise;
  p['arm' + inner] = ROSE_ARM.arm;
  p['elbow' + inner] = ROSE_ARM.elbow;
  p['raise' + outer] = 0.1;
  p['arm' + outer] = 0;
  p['elbow' + outer] = 0.5;
  return p;
}

// Hug: a gentle sway while facing each other. The old hugSpin swung
// facing +/-1.4 rad, which read as spinning front-to-back.
export function hugSway(t) {
  return Math.sin(t * 2.2) * 0.16;
}
