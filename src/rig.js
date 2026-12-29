import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Procedural auto-rig for the Tripo GLB characters.
//
// The models are static single meshes in T-pose with NO skeleton. This module
// builds one at load time: vertices are assigned to bones by position
// (arms = out past the shoulders in the shoulder-height band, legs = below
// the hips split by side, head/torso core by height) with smooth falloff
// near every joint so jacket/skirt/hair stretch gently instead of tearing.
// Because the rig is derived from proportions, swapping in a regenerated
// GLB tonight needs no code change — it gets auto-rigged the same way.
//
// All coordinates are character units: model normalized to TARGET_H tall,
// feet at y=0, centred on x/z, facing +Z. Side "L" is the +X arm/leg,
// side "R" is the -X arm/leg.
// ---------------------------------------------------------------------------

export const TARGET_H = 2.35;

// Joint layout as fractions of model height (measured from the real GLBs:
// huge chibi head, shoulders ~half height, arms straight out sideways).
const LAYOUT = {
  boy: {
    shoulderY: 0.485, shoulderX: 0.125, elbowX: 0.225, wristX: 0.335, armZ: 0.0,
    armBandY: 0.07, hipY: 0.34, hipX: 0.055, kneeY: 0.19, neckY: 0.56,
    legTopY: 0.33, legRadX: 0.085, legRadZ: 0.15
  },
  girl: {
    shoulderY: 0.50, shoulderX: 0.17, elbowX: 0.29, wristX: 0.41, armZ: -0.05,
    armBandY: 0.055, hipY: 0.36, hipX: 0.06, kneeY: 0.20, neckY: 0.58,
    // Skirt hem sits ~0.26 of height and flares wide (max|x| 0.63,
    // max|z| 0.62 in character units at hem height). Legs must only
    // claim vertices BELOW the hem and CLOSE to the leg axis, or the
    // skirt gets assigned to thigh bones and flies with every step.
    legTopY: 0.255, legRadX: 0.075, legRadZ: 0.13
  }
};

export function layoutFor(kind) {
  const f = LAYOUT[kind] || LAYOUT.boy;
  const u = {};
  for (const k in f) u[k] = f[k] * TARGET_H;
  return u;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
function smoothstep(a, b, v) {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

// Bone indices
export const BONE = {
  hips: 0, spine: 1, chest: 2, head: 3,
  upperArmL: 4, forearmL: 5, upperArmR: 6, forearmR: 7,
  thighL: 8, shinL: 9, thighR: 10, shinR: 11
};
const BONE_COUNT = 12;

// Skin weights for a position attribute (already normalized to character
// units). Returns { skinIndex, skinWeight } BufferAttributes, top-4 bones.
export function computeSkinWeights(positions, kind) {
  const L = layoutFor(kind);
  const n = positions.count;
  const index = new Uint16Array(n * 4);
  const weight = new Float32Array(n * 4);

  for (let i = 0; i < n; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    const ax = Math.abs(x);
    const w = new Float64Array(BONE_COUNT);

    // --- Arms: out past the shoulder, in the shoulder-height band,
    // near the arm's z plane (keeps long hair / skirt out of the arms).
    const armGateY = 1 - smoothstep(L.armBandY, L.armBandY + 0.24, Math.abs(y - L.shoulderY));
    const armGateZ = 1 - smoothstep(0.34, 0.55, Math.abs(z - L.armZ));
    const arm = smoothstep(L.shoulderX - 0.12, L.shoulderX + 0.16, ax) * armGateY * armGateZ;
    const foreFrac = smoothstep(L.elbowX - 0.10, L.elbowX + 0.10, ax);
    if (x >= 0) {
      w[BONE.upperArmL] += arm * (1 - foreFrac);
      w[BONE.forearmL] += arm * foreFrac;
    } else {
      w[BONE.upperArmR] += arm * (1 - foreFrac);
      w[BONE.forearmR] += arm * foreFrac;
    }

    // --- Legs: only below legTopY (under the skirt hem / jacket hem)
    // AND close to the leg axis in xz (elliptical distance). The old
    // gate claimed everything below the hips within |x|<0.36, which put
    // the girl's whole skirt front/back on the thigh bones — her
    // clothes flew with every step. Skirt/jacket cloth now stays with
    // hips/spine and only sways gently with the hip roll.
    const legGateY = 1 - smoothstep(L.legTopY - 0.03, L.legTopY + 0.13, y);
    const legDist = Math.hypot((ax - L.hipX) / L.legRadX, z / L.legRadZ);
    const legGateR = 1 - smoothstep(1.15, 2.1, legDist);
    const leg = Math.max(0, 1 - arm) * legGateY * legGateR;
    const shinFrac = 1 - smoothstep(L.kneeY - 0.11, L.kneeY + 0.11, y);
    const sideL = smoothstep(-0.07, 0.07, x);
    w[BONE.thighL] += leg * sideL * (1 - shinFrac);
    w[BONE.shinL] += leg * sideL * shinFrac;
    w[BONE.thighR] += leg * (1 - sideL) * (1 - shinFrac);
    w[BONE.shinR] += leg * (1 - sideL) * shinFrac;

    // --- Core: whatever is left goes to head / chest / spine / hips by height.
    const rest = Math.max(0, 1 - arm - leg);
    const headFrac = smoothstep(L.neckY - 0.07, L.neckY + 0.18, y);
    const chestFrac = smoothstep(L.hipY + 0.24, L.hipY + 0.48, y);
    const spineFrac = smoothstep(L.hipY - 0.02, L.hipY + 0.22, y);
    w[BONE.head] += rest * headFrac;
    const torso = rest * (1 - headFrac);
    w[BONE.chest] += torso * chestFrac;
    w[BONE.spine] += torso * (1 - chestFrac) * spineFrac;
    w[BONE.hips] += torso * (1 - chestFrac) * (1 - spineFrac);

    // Keep top 4, normalize.
    const order = [...w.keys()].sort((a, b) => w[b] - w[a]).slice(0, 4);
    let sum = 0;
    for (const b of order) sum += w[b];
    if (sum <= 0) { order[0] = BONE.hips; sum = 1; w[BONE.hips] = 1; }
    for (let k = 0; k < 4; k++) {
      index[i * 4 + k] = order[k];
      weight[i * 4 + k] = w[order[k]] / sum;
    }
  }
  return {
    skinIndex: new THREE.BufferAttribute(index, 4),
    skinWeight: new THREE.BufferAttribute(weight, 4)
  };
}

// Build the bone hierarchy in character units (rest pose = T-pose,
// all bone rotations identity, offsets only).
export function buildBones(kind) {
  const L = layoutFor(kind);
  const mk = (name, x, y, z) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    return b;
  };
  const hips = mk('hips', 0, L.hipY, 0);
  const spine = mk('spine', 0, 0.22, 0);
  const chestY = L.hipY + 0.44;
  const chest = mk('chest', 0, 0.22, 0);
  const head = mk('head', 0, Math.max(0.1, L.neckY + 0.10 - chestY), 0);
  hips.add(spine); spine.add(chest); chest.add(head);

  const upperArmL = mk('upperArmL', L.shoulderX, L.shoulderY - chestY, L.armZ);
  const forearmL = mk('forearmL', L.elbowX - L.shoulderX, 0, 0);
  const upperArmR = mk('upperArmR', -L.shoulderX, L.shoulderY - chestY, L.armZ);
  const forearmR = mk('forearmR', -(L.elbowX - L.shoulderX), 0, 0);
  chest.add(upperArmL, upperArmR);
  upperArmL.add(forearmL); upperArmR.add(forearmR);

  const thighL = mk('thighL', L.hipX, 0, 0);
  const shinL = mk('shinL', 0, -(L.hipY - L.kneeY), 0);
  const thighR = mk('thighR', -L.hipX, 0, 0);
  const shinR = mk('shinR', 0, -(L.hipY - L.kneeY), 0);
  hips.add(thighL, thighR);
  thighL.add(shinL); thighR.add(shinR);

  const bones = [];
  bones[BONE.hips] = hips; bones[BONE.spine] = spine;
  bones[BONE.chest] = chest; bones[BONE.head] = head;
  bones[BONE.upperArmL] = upperArmL; bones[BONE.forearmL] = forearmL;
  bones[BONE.upperArmR] = upperArmR; bones[BONE.forearmR] = forearmR;
  bones[BONE.thighL] = thighL; bones[BONE.shinL] = shinL;
  bones[BONE.thighR] = thighR; bones[BONE.shinR] = shinR;
  return { bones, root: hips, layout: L };
}

// Turn a plain mesh (geometry already normalized to character units) into
// a SkinnedMesh with the auto-rig. Returns { mesh, bones, layout }.
// Caller adds mesh + bones-root to the scene graph.
export function rigMesh(mesh, kind) {
  const geo = mesh.geometry;
  const { skinIndex, skinWeight } = computeSkinWeights(geo.attributes.position, kind);
  geo.setAttribute('skinIndex', skinIndex);
  geo.setAttribute('skinWeight', skinWeight);
  const { bones, root, layout } = buildBones(kind);
  const skinned = new THREE.SkinnedMesh(geo, mesh.material);
  skinned.frustumCulled = false;
  root.updateMatrixWorld(true);
  skinned.add(root);
  skinned.bind(new THREE.Skeleton(bones));
  return { mesh: skinned, bones, layout };
}

// ---------------------------------------------------------------------------
// Posing. Pose fields (all radians unless noted):
//   legL/legR     thigh swing, + = leg forward
//   kneeL/kneeR   knee bend, + = shin folds backward
//   armL/armR     arm swing, + = arm forward
//   raiseL/raiseR 0 = arm hangs at side, 0.5 = out sideways, 1 = overhead
//   elbowL/elbowR elbow bend, + = forearm forward/up
//   elbowSideL/R  forearm bend in the screen plane, + = hand rises beside
//                 the head (real wave: forearm up, wagging side to side)
//   twistL/twistR forearm roll about the arm axis; the models' palms face
//                 DOWN in T-pose, so twist ~ +/-PI/2 turns the palm to
//                 face the camera while waving
//   sit           0..1 seated (thighs forward, knees bent, feet dangling)
//   hipRoll/hipYaw/spineLean/headPitch/headRoll  small core motion
// Desired WORLD rotations are computed per bone, then converted to local
// (parent-relative) quaternions, so signs stay intuitive in any pose.
// ---------------------------------------------------------------------------
const _qx = new THREE.Quaternion();
const _qz = new THREE.Quaternion();
const _tmp = new THREE.Quaternion();
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
// Pooled world quaternions — applyRigPose runs every frame for both
// characters, so it must not allocate (lag fix).
const _world = Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion());

function worldQuatInto(q, rx, ry, rz) {
  // q = Ry * Rx * Rz  (Rz applied first, then Rx, then Ry)
  q.setFromAxisAngle(AXIS_Z, rz);
  _qx.setFromAxisAngle(AXIS_X, rx);
  q.premultiply(_qx);
  if (ry) { _qz.setFromAxisAngle(AXIS_Y, ry); q.premultiply(_qz); }
  return q;
}

export function applyRigPose(bones, p) {
  const sit = p.sit || 0;
  const world = _world;

  worldQuatInto(world[BONE.hips], p.spineLean ? p.spineLean * 0.3 : 0, p.hipYaw || 0, p.hipRoll || 0);
  worldQuatInto(world[BONE.spine], (p.spineLean || 0) * 0.6, (p.hipYaw || 0) * 0.6, (p.hipRoll || 0) * 0.5);
  // Chest counter-rotates against the hips (real walking torso twist),
  // head stays facing forward so the face is always visible/stable.
  worldQuatInto(world[BONE.chest], p.spineLean || 0, -(p.hipYaw || 0) * 0.45, (p.hipRoll || 0) * 0.3);
  worldQuatInto(world[BONE.head], (p.spineLean || 0) * 0.35 + (p.headPitch || 0), p.headYaw || 0, p.headRoll || 0);

  for (const side of [1, -1]) { // +1 = L (+X arm), -1 = R (-X arm)
    const sfx = side > 0 ? 'L' : 'R';
    const raise = p['raise' + sfx] || 0;
    const swing = (p['arm' + sfx] || 0) + 0.05; // arms rest a touch forward, not stiff
    const elbow = p['elbow' + sfx] ?? 0.38;
    const elbowSide = p['elbowSide' + sfx] || 0;
    const twist = p['twist' + sfx] || 0;
    // T-pose arm points sideways; rotate about Z to hang (raise 0),
    // out to the side (0.5) or overhead (1). Swing about X, forward +.
    // Rest hang is ~20 degrees out from the body so hands clear the
    // jacket/skirt instead of clipping into it.
    const down = 1.22 - raise * 2.35;
    worldQuatInto(world[BONE['upperArm' + sfx]], -swing, 0, -side * down);
    // Forearm hangs a little more vertical/inward than the upper arm
    // (natural carry angle) and bends forward at the elbow. elbowSide
    // bends it in the screen plane instead (hand up beside the head for
    // a real wave); twist rolls it about the arm axis so the palm can
    // face the camera (palms face down in the models' T-pose).
    worldQuatInto(world[BONE['forearm' + sfx]], -swing - elbow, 0, -side * (down + 0.1 - elbowSide));
    if (twist) {
      _qx.setFromAxisAngle(AXIS_X, side * twist);
      world[BONE['forearm' + sfx]].multiply(_qx);
    }

    const leg = (p['leg' + sfx] || 0) + sit * 1.45;   // FINAL 32: thigh horizontal
    const knee = (p['knee' + sfx] ?? 0.06) + sit * 1.45;  // shin dangles vertical
    worldQuatInto(world[BONE['thigh' + sfx]], -leg, 0, side * 0.02);
    worldQuatInto(world[BONE['shin' + sfx]], -leg + knee, 0, side * 0.02);
  }

  const parentOf = {
    [BONE.hips]: -1, [BONE.spine]: BONE.hips, [BONE.chest]: BONE.spine,
    [BONE.head]: BONE.chest,
    [BONE.upperArmL]: BONE.chest, [BONE.forearmL]: BONE.upperArmL,
    [BONE.upperArmR]: BONE.chest, [BONE.forearmR]: BONE.upperArmR,
    [BONE.thighL]: BONE.hips, [BONE.shinL]: BONE.thighL,
    [BONE.thighR]: BONE.hips, [BONE.shinR]: BONE.thighR
  };
  for (let i = 0; i < BONE_COUNT; i++) {
    const parent = parentOf[i];
    if (parent < 0) {
      bones[i].quaternion.copy(world[i]);
    } else {
      _tmp.copy(world[parent]).invert().multiply(world[i]);
      bones[i].quaternion.copy(_tmp);
    }
  }
}

// ---------------------------------------------------------------------------
// Girl geometry mitigation (FINAL 2 "pet bahar aaya hua hai").
// Her baked model has a very deep torso: sweater front reaches
// z=+0.58 at waist height (boy: +0.23), so she reads belly-out and
// the clothes look blown up. We cannot rebake the texture, but we can
// gently reshape the mesh at load: pull the front of the sweater /
// skirt waist in toward the body with a smooth bell falloff, and
// taper the waist slightly. Hair (y>1.35), face, arms (|x|>0.5) and
// legs are untouched. Applied identically in the app and the preview
// so what is previewed is what ships.
// positions: a THREE.BufferAttribute in character units.
export function shapeCharacterGeometry(positions, kind) {
  // FINAL 83: new HY3D girl dress is already flat/correct; old reshape distorted it.
  return positions;
  if (kind !== 'girl') return positions;
  const bell = (y, lo, hi) => {
    const t = (y - lo) / (hi - lo);
    return t <= 0 || t >= 1 ? 0 : Math.sin(t * Math.PI);
  };
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    let nx = x, nz = z;
    // Sweater/skirt front: pull belly in (strongest at waist ~y=1.0).
    if (z > 0 && Math.abs(x) < 0.5) {
      const k = bell(y, 0.62, 1.38) * (1 - Math.abs(x) / 0.5);
      nz = z * (1 - 0.4 * k);
    }
    // Waist taper: slim the silhouette through skirt + sweater hem,
    // never the arms out at the sides or the hair above.
    if (y > 0.68 && y < 1.22 && Math.abs(x) < 0.72) {
      const k = bell(y, 0.68, 1.22);
      nx = x * (1 - 0.09 * k);
    }
    if (nx !== x || nz !== z) positions.setXYZ(i, nx, y, nz);
  }
  positions.needsUpdate = true;
  return positions;
}
