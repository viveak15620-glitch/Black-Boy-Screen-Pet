// Auto-emote scheduling + ignore/attention stages (pure logic, no DOM,
// so it can be unit-tested headlessly — see test-emotes.mjs).
//
// Why emotes felt dead before: the auto timer only ticked in idle, reset
// to 16-36s, and long actions (table/hammer/spider) ate most of the
// picks; worse, the angry state reset the ignore clock to 70s, so the
// ask/girlfriend stage at 90s could never be reached. Now: lively
// 6-11s cadence, emote-first weighted picks rotating for variety, and
// clean ignore stages that always progress bored -> angry -> ask.

export const IGNORE = { bored: 25, angry: 45, ask: 70 };

// Which ignore stage applies after `idleSince` seconds without a click.
export function ignoreStage(idleSince) {
  if (idleSince >= IGNORE.ask) return 'ask';
  if (idleSince >= IGNORE.angry) return 'angry';
  if (idleSince >= IGNORE.bored) return 'bored';
  return 'ok';
}

// Seconds until the next auto action. Short first delay so he emotes
// soon after launch, then a lively-but-not-annoying cadence.
export function nextAutoDelay(first = false, rand = Math.random) {
  return first ? 3.5 + rand() * 2.5 : 6 + rand() * 5;
}

// Weighted auto actions. Emotions/flirt/wave/dance dominate; the long
// set-pieces (table, boo, hammer, spider) are rarer treats.
const ACTIONS = [
  ['flirt', 26],   // love/wink/shy/smug + flirt line + hearts
  ['laugh', 10],
  ['wave', 14],
  ['dance', 12],
  ['walk', 10],
  ['table', 5],
  ['boo', 5],
  ['hammer', 3.5],
  ['spider', 3.5],
  ['depth', 4],
  ['cold', 4],     // winter shiver + snowfall
  ['sleep', 3.5]   // walks to corner bed, sleeps, wakes with stretch
];
const TOTAL = ACTIONS.reduce((s, [, w]) => s + w, 0);

// Pick an action for roll r in [0,1). `last` avoids repeating the same
// action twice in a row (variety reads as alive).
export function pickAutoAction(r, last = null) {
  let x = ((r % 1) + 1) % 1 * TOTAL;
  let pick = ACTIONS[ACTIONS.length - 1][0];
  for (const [name, w] of ACTIONS) {
    if (x < w) { pick = name; break; }
    x -= w;
  }
  if (pick === last) {
    const i = ACTIONS.findIndex(([n]) => n === pick);
    pick = ACTIONS[(i + 1) % ACTIONS.length][0];
  }
  return pick;
}

// Rotating flirt emotions so consecutive flirts don't look identical.
const FLIRT_EMOTIONS = ['love', 'wink', 'shy', 'smug', 'love', 'laugh'];
export function flirtEmotion(i) {
  return FLIRT_EMOTIONS[((i % FLIRT_EMOTIONS.length) + FLIRT_EMOTIONS.length) % FLIRT_EMOTIONS.length];
}
