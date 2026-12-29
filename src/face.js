// Face measurements in character units, relative to the head bone
// (head bone y~1.42 boy / ~1.46 girl), measured from the real models.
// Shared by character.js (blink lids) and the headless preview script
// so the preview shows exactly what ships.
//
// v6: LESS IS MORE. The v5 nose bump + nose shadow + mouth arc + eye
// sparkles made the face look swollen/dirty, and the dark lash band on
// the lids read as ugly eyebrows. All of that is gone: the baked face
// stays clean, the only addition is a skin-matched blink lid with no
// dark band, invisible while the eye is open.
export const FACE = {
  boy: { eyeX: 0.21, eyeY: 0.24, eyeZ: 0.46, eyeR: 0.11, lid: 0xf3cfae }, // FINAL 79 HY3D boy,
  girl: { eyeX: 0.20, eyeY: 0.13, eyeZ: 0.62, eyeR: 0.11, lid: 0xf3cfae } // FINAL 80 HY3D girl
};
