// Chickcharney: pure game logic. No DOM, no network. Shared by the page and the tests.

export const N = 15;
export const CENTER = 7 * N + 7;
export const RACK = 7;
export const FULL_RACK_BONUS = 40;        // "Junkanoo": all seven tiles in one move
export const DEFAULT_BAHAMIAN_BONUS = 10; // flat, per listed Bahamian word formed

// Our own premium layout, defined on one quadrant and mirrored both ways.
// Keys are "r,c" with r,c in 0..7 (r,c folded toward the centre).
const Q = {
  '0,3': 'W3', '3,0': 'W3',
  '2,2': 'W2', '1,6': 'W2', '6,1': 'W2', '7,7': 'W2',
  '4,7': 'L2', '7,4': 'L2',
  '0,0': 'L3', '1,4': 'L3', '4,1': 'L3', '5,5': 'L3',
  '0,7': 'L2', '7,0': 'L2', '2,6': 'L2', '6,2': 'L2', '3,3': 'L2', '6,6': 'L2',
};
export function premium(i) {
  const r = Math.floor(i / N), c = i % N;
  const qr = Math.min(r, N - 1 - r), qc = Math.min(c, N - 1 - c);
  return Q[qr + ',' + qc] || null;
}

// Tile set: 102 tiles, two of them hyphens (Scrabble won't, Chickcharney does). Counts and values are our own tuning.
export const TILES = {
  A: [9, 1], B: [2, 3], C: [2, 3], D: [4, 2], E: [12, 1], F: [2, 4], G: [3, 2],
  H: [2, 3], I: [8, 1], J: [1, 9], K: [1, 4], L: [4, 1], M: [2, 3], N: [6, 1],
  O: [8, 1], P: [2, 3], Q: [1, 10], R: [6, 1], S: [5, 1], T: [6, 1], U: [4, 1],
  V: [2, 5], W: [2, 4], X: [1, 8], Y: [2, 3], Z: [1, 10], '-': [2, 2], '?': [2, 0],
};
export const value = (t) => (t.blank ? 0 : TILES[t.l][1]);

export function shuffle(a, rnd = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newBag(rnd) {
  const bag = [];
  for (const [l, [n]] of Object.entries(TILES)) for (let k = 0; k < n; k++) bag.push(l);
  return shuffle(bag, rnd);
}

// Normalise a word for the Bahamian list: letters only, upper case.
// Keys keep hyphens: "Conchy Joe" -> CONCHYJOE, "sip-sip" -> SIP-SIP.
// Matching ignores them, so SIP-SIP and SIPSIP both earn the bonus.
export const wordKey = (w) => String(w).toUpperCase().replace(/[^A-Z-]/g, '');
const bare = (w) => w.replace(/-/g, '');

export function newGame(rnd) {
  const bag = newBag(rnd);
  const racks = [bag.splice(0, RACK), bag.splice(0, RACK)];
  return {
    board: Array(N * N).fill(null), // null or {l, blank, by, m}
    bag, racks, scores: [0, 0], turn: 0, moves: [], scoreless: 0,
    status: 'active', winner: null, challenge: null,
  };
}

// placements: [{i, l, blank}] with l the letter shown on the board.
export function analyse(board, placements) {
  if (!placements.length) return { error: 'Put some tiles down first.' };
  const set = new Map();
  for (const p of placements) {
    if (p.i < 0 || p.i >= N * N) return { error: 'Off the board.' };
    if (board[p.i] || set.has(p.i)) return { error: 'That square is taken.' };
    set.set(p.i, p);
  }
  const at = (i) => board[i] || set.get(i) || null;
  const rows = new Set(placements.map((p) => Math.floor(p.i / N)));
  const cols = new Set(placements.map((p) => p.i % N));
  let dir;
  if (rows.size === 1 && cols.size === 1) dir = null;
  else if (rows.size === 1) dir = 1;
  else if (cols.size === 1) dir = N;
  else return { error: 'Tiles have to go in one line.' };

  const empty = board.every((x) => !x);
  if (empty && !set.has(CENTER)) return { error: 'The first word has to cover the star.' };

  // Single tile: pick the axis that makes the longer word.
  if (dir === null) {
    const i = placements[0].i;
    const lenH = span(at, i, 1).length, lenV = span(at, i, N).length;
    dir = lenH >= lenV ? 1 : N;
    if (lenH === 1 && lenV === 1 && !empty) return { error: 'It has to touch the tiles already down.' };
  }

  // Contiguity: everything between first and last placement must be filled.
  const idx = placements.map((p) => p.i).sort((a, b) => a - b);
  for (let i = idx[0]; i <= idx[idx.length - 1]; i += dir) {
    if (!at(i)) return { error: 'No gaps in the line.' };
    if (dir === 1 && Math.floor(i / N) !== Math.floor(idx[0] / N)) return { error: 'No gaps in the line.' };
  }

  const words = [];
  const main = span(at, idx[0], dir);
  if (main.length > 1) words.push(main);
  const cross = dir === 1 ? N : 1;
  for (const i of idx) {
    const w = span(at, i, cross);
    if (w.length > 1) words.push(w);
  }
  if (!words.length) return { error: 'One letter is not a word, even here.' };
  if (!empty) {
    const touches = words.some((w) => w.some((i) => board[i]));
    if (!touches) return { error: 'It has to touch the tiles already down.' };
  }

  let total = 0;
  const out = words.map((w) => {
    let sum = 0, mult = 1;
    for (const i of w) {
      const t = at(i);
      let v = value(t);
      if (set.has(i)) {
        const pm = premium(i);
        if (pm === 'L2') v *= 2;
        if (pm === 'L3') v *= 3;
        if (pm === 'W2') mult *= 2;
        if (pm === 'W3') mult *= 3;
      }
      sum += v;
    }
    const text = w.map((i) => at(i).l).join('');
    total += sum * mult;
    return { text, score: sum * mult, cells: w };
  });
  const bingo = placements.length === RACK ? FULL_RACK_BONUS : 0;
  return { words: out, base: total, bingo };
}

function span(at, i, d) {
  // Walk back to the start of the run through i along d, then forward.
  const sameLine = (a, b) => d !== 1 || Math.floor(a / N) === Math.floor(b / N);
  let s = i;
  while (s - d >= 0 && sameLine(s - d, s) && at(s - d)) s -= d;
  const cells = [];
  for (let k = s; k < N * N && sameLine(k, s) && at(k); k += d) cells.push(k);
  return cells;
}

export function bahamianHits(words, list, bonus = DEFAULT_BAHAMIAN_BONUS) {
  const keys = new Set([...list].map(bare));
  const hits = words.filter((w) => keys.has(bare(w.text))).map((w) => w.text);
  return { hits, bonus: hits.length * bonus };
}

// Apply a play to a game state (mutates g). seat must be g.turn.
// list: Set of Bahamian keys currently live.
export function play(g, seat, placements, list, opts = {}) {
  if (g.status !== 'active') throw new Error('This game is over.');
  if (g.turn !== seat) throw new Error("It isn't your turn.");
  const rack = g.racks[seat].slice();
  for (const p of placements) {
    const want = p.blank ? '?' : p.l;
    const k = rack.indexOf(want);
    if (k < 0) throw new Error('That tile is not on your rack.');
    rack.splice(k, 1);
  }
  const a = analyse(g.board, placements);
  if (a.error) throw new Error(a.error);
  const bb = bahamianHits(a.words, list, opts.bonus ?? DEFAULT_BAHAMIAN_BONUS);
  const score = a.base + a.bingo + bb.bonus;
  const before = { rack: g.racks[seat].slice(), scores: g.scores.slice(), scoreless: g.scoreless };
  const m = g.moves.length;
  for (const p of placements) g.board[p.i] = { l: p.l, blank: !!p.blank, by: seat, m };
  const drawn = g.bag.splice(0, RACK - rack.length);
  g.racks[seat] = rack.concat(drawn);
  g.scores[seat] += score;
  g.scoreless = 0;
  g.moves.push({
    seat, kind: 'play', score, base: a.base, bingo: a.bingo, bahamian: bb.hits, bahamianBonus: bb.bonus,
    words: a.words.map((w) => ({ text: w.text, score: w.score })), cells: placements.map((p) => p.i),
    drawn, before, at: opts.now ?? Date.now(),
  });
  g.challenge = null;
  if (!g.racks[seat].length && !g.bag.length) finish(g, seat);
  else g.turn = 1 - seat;
  return g.moves[m];
}

export function pass(g, seat, opts = {}) {
  if (g.status !== 'active' || g.turn !== seat) throw new Error("It isn't your turn.");
  g.moves.push({ seat, kind: 'pass', score: 0, at: opts.now ?? Date.now() });
  g.challenge = null;
  g.scoreless++;
  endIfStalled(g);
  if (g.status === 'active') g.turn = 1 - seat;
}

export function swap(g, seat, letters, rnd, opts = {}) {
  if (g.status !== 'active' || g.turn !== seat) throw new Error("It isn't your turn.");
  if (g.bag.length < RACK) throw new Error('Fewer than seven tiles left in the bag: no swapping.');
  if (!letters.length) throw new Error('Pick the tiles to swap.');
  const rack = g.racks[seat].slice();
  for (const l of letters) {
    const k = rack.indexOf(l);
    if (k < 0) throw new Error('That tile is not on your rack.');
    rack.splice(k, 1);
  }
  const drawn = g.bag.splice(0, letters.length);
  g.bag = shuffle(g.bag.concat(letters), rnd);
  g.racks[seat] = rack.concat(drawn);
  g.moves.push({ seat, kind: 'swap', count: letters.length, score: 0, at: opts.now ?? Date.now() });
  g.challenge = null;
  g.scoreless++;
  endIfStalled(g);
  if (g.status === 'active') g.turn = 1 - seat;
}

function endIfStalled(g) {
  if (g.scoreless >= 6) finish(g, null);
}

function finish(g, out) {
  // Leftover tiles count against whoever holds them; whoever went out gets them.
  const left = g.racks.map((r) => r.reduce((s, l) => s + (l === '?' ? 0 : TILES[l][1]), 0));
  for (const s of [0, 1]) g.scores[s] -= left[s];
  if (out !== null) g.scores[out] += left[1 - out];
  g.status = 'over';
  g.endedBy = out === null ? 'stalled' : 'out';
  g.winner = g.scores[0] === g.scores[1] ? -1 : g.scores[0] > g.scores[1] ? 0 : 1;
}

// Challenges: anything goes, so a challenge is a flag for the chat, not a ruling.
export function challenge(g, seat, opts = {}) {
  const last = g.moves[g.moves.length - 1];
  if (!last || last.kind !== 'play' || last.seat === seat) throw new Error('Nothing of theirs to challenge.');
  if (last.takenBack) throw new Error('Already taken back.');
  g.challenge = { by: seat, move: g.moves.length - 1, at: opts.now ?? Date.now() };
}

export function dropChallenge(g) { g.challenge = null; }

// The player who made the last play concedes it: tiles go home, points come off,
// drawn tiles go back on top of the bag, and they lose the turn.
export function takeBack(g, seat) {
  const k = g.moves.length - 1, m = g.moves[k];
  if (!m || m.kind !== 'play' || m.seat !== seat || m.takenBack) throw new Error('Only your own last word can be taken back.');
  for (const i of m.cells) g.board[i] = null;
  g.bag = m.drawn.concat(g.bag);
  g.racks[seat] = m.before.rack;
  g.scores = m.before.scores.slice();
  g.scoreless = m.before.scoreless + 1;
  m.takenBack = true;
  g.challenge = null;
  if (g.status === 'over') { g.status = 'active'; g.winner = null; g.endedBy = null; }
  g.turn = 1 - seat;
}

export function resign(g, seat) {
  g.status = 'over'; g.endedBy = 'resigned'; g.winner = 1 - seat;
}
