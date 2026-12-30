import * as L from './logic.js';
import { makeStore, newId } from './store.js';
import { firebaseConfig } from './config.js';

const STARTER_WORDS = [
  ['potcake', 'mixed-breed island dog; also the crusty rice left in the pot'],
  ['sip-sip', 'gossip'], ['Conchy Joe', 'white Bahamian'], ['boungy', 'backside'],
  ['jitney', 'minibus'], ['chickcharney', 'Andros trickster creature'],
  ['mudda sick', 'exclamation of astonishment'], ['goombay', 'drum music'],
  ['duff', 'steamed fruit pudding'], ['cay', 'small low island'], ['conch', 'the shellfish'],
  ['biggity', 'stuck-up, too big for your boots'],
];

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const q = new URLSearchParams(location.search);
const sid = q.get('s');
const seat = q.get('p') === '1' ? 1 : 0;

let store, series = null, game = null, gid = null, words = [], chat = [];
let unsubGame = () => {}, unsubChat = () => {};
const ui = { pending: [], sel: null, swap: null, rack: [], rackSig: '', tab: 'chat', zoom: false, seenChat: 0, busy: false };

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}
const name = (s) => (series?.names?.[s]) || (s === seat ? 'You' : 'Them');
const liveList = () => new Set(words.filter((w) => !w.struck).map((w) => w.key));
const link = (p) => `${location.origin}${location.pathname}?s=${sid}&p=${p}`;

// ---------- boot ----------
(async () => {
  try { store = await makeStore(firebaseConfig); }
  catch (e) { app.innerHTML = `<div class="card"><h2>Can't reach the game server</h2><p>${esc(e.message)}</p><button id="retry">Try again</button></div>`; $('#retry').onclick = () => location.reload(); return; }
  if (!sid) return home();
  const s = await store.getSeries(sid);
  if (!s) { app.innerHTML = `<div class="card"><h2>No game at this link</h2><p>Check the link, or <a href="${location.pathname}">start a new one</a>.</p></div>`; return; }
  store.watchSeries(sid, (s) => { series = s; follow(); });
  store.watchWords(sid, (w) => { words = w.sort((a, b) => a.key.localeCompare(b.key)); render(); });
})();

function follow() {
  if (!series) return;
  if (!series.names[seat]) return join();
  if (series.current !== gid) {
    gid = series.current; unsubGame(); unsubChat(); game = null; chat = []; ui.pending = []; ui.seenChat = 0;
    unsubGame = store.watchGame(sid, gid, (g) => { game = g; afterGame(); render(); });
    unsubChat = store.watchChat(sid, gid, (c) => { chat = c; render(); });
  }
  render();
}

function afterGame() {
  if (!game) return;
  // Pending tiles that the opponent has since covered are dropped.
  ui.pending = ui.pending.filter((p) => !game.board[p.i]);
  if (game.status === 'over' && !(series.record || []).some((r) => r.gid === gid)) {
    store.txSeries(sid, (s) => {
      s.record = s.record || [];
      if (s.record.some((r) => r.gid === gid)) return;
      const best = game.moves.filter((m) => m.kind === 'play' && !m.takenBack).sort((a, b) => b.score - a.score)[0];
      s.record.push({ gid, scores: game.scores.slice(), winner: game.winner, endedBy: game.endedBy, at: Date.now(),
        best: best ? { seat: best.seat, word: best.words[0].text, score: best.score } : null });
    }).catch(() => {});
  }
}

// ---------- home / join ----------
function home() {
  app.innerHTML = `
  <header><img src="icon.svg" alt=""><h1>Chickcharney</h1>${store.mode === 'local' ? '<span class="mode">local mode</span>' : ''}</header>
  <div class="card"><h2>Start a rivalry</h2>
    <p>Two players, no dictionary police, Bahamian words score extra.</p>
    <label>Your name</label><input id="n0" maxlength="24" autocomplete="off">
    <label>Their name (they can fix it)</label><input id="n1" maxlength="24" autocomplete="off">
    <p><button id="go">Deal</button></p></div>`;
  $('#go').onclick = async () => {
    const n0 = $('#n0').value.trim(), n1 = $('#n1').value.trim();
    if (!n0) return toast('Name first.');
    $('#go').disabled = true;
    const s = newId(20), g = 'g1';
    const gm = L.newGame();
    await store.setSeries(s, { names: [n0, null], invited: n1 || null, current: g, record: [], bonus: L.DEFAULT_BAHAMIAN_BONUS, created: Date.now(), n: 1 });
    await store.setGame(s, g, gm);
    const now = Date.now();
    await Promise.all(STARTER_WORDS.map(([w, m]) => store.putWord(s, { key: L.wordKey(w), text: w, meaning: m, by: 'starter', at: now })));
    location.href = `${location.pathname}?s=${s}&p=0`;
  };
}

function join() {
  app.innerHTML = `
  <header><img src="icon.svg" alt=""><h1>Chickcharney</h1></header>
  <div class="card"><h2>${esc(series.names[1 - seat] || 'Someone')} wants a game</h2>
    <label>Your name</label><input id="nm" maxlength="24" value="${esc(series.invited || '')}">
    <p><button id="go">Sit down</button></p>
    <p class="small">Save this page to your home screen. It's your seat: the same link carries every rematch.</p></div>`;
  $('#go').onclick = async () => {
    const n = $('#nm').value.trim(); if (!n) return toast('Name first.');
    await store.txSeries(sid, (s) => { if (!s.names[seat]) s.names[seat] = n; });
  };
}

// ---------- render ----------
function syncRack() {
  const r = game.racks[seat];
  const sig = r.slice().sort().join('');
  if (sig !== ui.rackSig) { ui.rackSig = sig; ui.rack = r.map((l, k) => ({ l, id: k + ':' + l })); ui.pending = []; ui.sel = null; ui.swap = null; }
}

function render() {
  if (!series || !series.names[seat] || !gid) return;
  if (!game) { app.innerHTML = '<p class="loading">Dealing…</p>'; return; }
  syncRack();
  const keep = ['chatin', 'wordin', 'meanin'].map((id) => [id, $('#' + id)?.value, document.activeElement?.id === id]);
  const mine = game.status === 'active' && game.turn === seat;
  document.title = (mine ? '● Your turn · ' : '') + 'Chickcharney';
  const lastMove = game.moves[game.moves.length - 1];
  const lastCells = new Set(lastMove && lastMove.kind === 'play' && !lastMove.takenBack ? lastMove.cells : []);
  const pend = new Map(ui.pending.map((p) => [p.i, p]));

  let board = '';
  for (let i = 0; i < 225; i++) {
    const pm = L.premium(i), t = game.board[i], p = pend.get(i);
    const label = { W3: '3W', W2: '2W', L3: '3L', L2: '2L' }[pm] || '';
    let inner = i === L.CENTER && !t && !p ? '' : label;
    if (t) inner = `<div class="tile ${t.blank ? 'blank' : ''} ${lastCells.has(i) ? 'last' : ''}">${esc(t.l)}${t.blank ? '' : `<sub>${L.TILES[t.l]?.[1] ?? ''}</sub>`}</div>`;
    else if (p) inner = `<div class="tile pending ${p.blank ? 'blank' : ''}">${esc(p.l)}${p.blank ? '' : `<sub>${L.TILES[p.l]?.[1] ?? ''}</sub>`}</div>`;
    board += `<div class="cell ${pm || ''} ${i === L.CENTER && !t && !p ? 'star' : ''}" data-i="${i}">${inner}</div>`;
  }

  const used = new Set(ui.pending.map((p) => p.id));
  const rack = ui.rack.map((t) => `<div class="rtile ${ui.sel === t.id ? 'sel' : ''} ${used.has(t.id) ? 'used' : ''} ${ui.swap?.has(t.id) ? 'swap' : ''}" data-id="${t.id}">${t.l === '?' ? '' : esc(t.l)}${t.l === '?' ? '' : `<sub>${L.TILES[t.l]?.[1] ?? ''}</sub>`}</div>`).join('');

  let preview = '', bad = false;
  if (ui.pending.length) {
    const a = L.analyse(game.board, ui.pending);
    if (a.error) { preview = a.error; bad = true; }
    else {
      const bh = L.bahamianHits(a.words, liveList(), series.bonus ?? L.DEFAULT_BAHAMIAN_BONUS);
      preview = `${a.words.map((w) => (bh.hits.includes(w.text) ? `<span class="bh">${esc(w.text)}</span>` : esc(w.text))).join(' · ')} → <b>${a.base + a.bingo + bh.bonus}</b>`
        + (a.bingo ? ' (Junkanoo +' + a.bingo + ')' : '') + (bh.bonus ? ` (Bahamian +${bh.bonus})` : '');
    }
  } else if (ui.swap) preview = 'Tap the tiles to swap, then Swap again.';

  let banner;
  if (game.status === 'over') {
    const w = game.winner;
    banner = `<div class="banner over">${w === -1 ? 'A draw. Suspicious.' : w === seat ? 'You won. Screenshot it.' : `${esc(name(w))} wins.`} ${game.scores[0]}–${game.scores[1]}</div>`;
  } else banner = mine ? `<div class="banner mine">Your turn</div>` : `<div class="banner theirs">Waiting on ${esc(name(1 - seat))}</div>`;

  app.innerHTML = `
  <header><img src="icon.svg" alt=""><h1>Chickcharney</h1>
    ${store.mode === 'local' ? '<span class="mode">local mode</span>' : ''}<span class="small">bag ${game.bag.length}</span></header>
  ${!series.names[1 - seat] ? `<div class="linkbox">Send this to ${esc(series.invited || 'your opponent')} once. It's their seat for good:<br><b>${esc(link(1 - seat))}</b><br><button id="share">Share link</button></div>` : ''}
  <div class="scores">${[seat, 1 - seat].map((s) => `<div class="score ${game.status === 'active' && game.turn === s ? 'on' : ''}"><div class="n">${esc(name(s))}</div><div class="p">${game.scores[s]}</div></div>`).join('')}</div>
  ${banner}
  <div class="boardwrap ${ui.zoom ? 'zoom' : ''}"><div class="board" id="board">${board}</div></div>
  <div class="preview ${bad ? 'bad' : ''}">${preview}</div>
  <div class="rack" id="rack">${rack}</div>
  ${game.status === 'active' ? `<div class="actions">
    <button id="play" ${!mine || !ui.pending.length || bad ? 'disabled' : ''}>Play</button>
    <button class="ghost" id="recall" ${!ui.pending.length ? 'disabled' : ''}>Recall</button>
    <button class="ghost" id="shuffle">Shuffle</button>
    <button class="ghost" id="swap" ${!mine || game.bag.length < L.RACK ? 'disabled' : ''}>${ui.swap ? 'Swap ' + ui.swap.size : 'Swap'}</button>
    <button class="ghost" id="pass" ${!mine ? 'disabled' : ''}>Pass</button>
    <button class="ghost" id="zoom">${ui.zoom ? '−' : '+'}</button>
  </div>` : `<div class="actions"><button id="rematch">Rematch</button><button class="ghost" id="zoom">${ui.zoom ? '−' : '+'}</button></div>`}
  ${lastMoveHTML(lastMove)}
  <div class="tabs">${['chat', 'words', 'moves', 'record', 'more'].map((t) => `<button data-tab="${t}" class="${ui.tab === t ? 'on' : ''}">${{ chat: 'Chat', words: 'Bahamian', moves: 'Moves', record: 'Record', more: '⋯' }[t]}${t === 'chat' && chat.length > ui.seenChat && ui.tab !== 'chat' ? ' <span class="dot">●</span>' : ''}</button>`).join('')}</div>
  <div class="panel">${panel()}</div>`;
  if (ui.tab === 'chat') ui.seenChat = chat.length;
  for (const [id, v, f] of keep) { const el = $('#' + id); if (el && v) el.value = v; if (el && f) el.focus(); }
  wire();
}

function moveText(m) {
  const who = esc(name(m.seat));
  if (m.kind === 'pass') return `${who} passed`;
  if (m.kind === 'swap') return `${who} swapped ${m.count}`;
  const ws = m.words.map((w) => (m.bahamian?.includes(w.text) ? `<span class="bh">${esc(w.text)}</span>` : `<b>${esc(w.text)}</b>`)).join(', ');
  let s = `${who} played ${ws} for <b>${+m.score}</b>`;
  if (m.bingo) s += ' · Junkanoo!';
  if (m.bahamianBonus) s += ` · <span class="bh">Bahamian +${+m.bahamianBonus}</span>`;
  if (m.takenBack) s = `<span class="struck">${s}</span> (taken back)`;
  return s;
}

function lastMoveHTML(m) {
  if (!m) return `<div class="last-move">${esc(name(game.turn))} goes first. Cover the star.</div>`;
  let h = moveText(m), row = '';
  const c = game.challenge;
  if (c) {
    h += `<div class="flag">⚑ ${esc(name(c.by))} is calling shenanigans. Settle it in chat.</div>`;
    if (m.seat === seat) row = `<button class="warn" id="takeback">Fine, take it back</button><button class="ghost" id="stand">It stands</button>`;
    else row = `<button class="ghost" id="drop">Drop the challenge</button>`;
  } else if (m.kind === 'play' && !m.takenBack && m.seat !== seat) {
    row = `<button class="ghost" id="challenge">⚑ Challenge</button>`;
  }
  return `<div class="last-move">${h}${row ? `<div class="row">${row}</div>` : ''}</div>`;
}

function panel() {
  if (ui.tab === 'chat') return `<ul class="chat">${chat.map((m) => m.kind === 'sys'
    ? `<li class="sys">${esc(m.text)}</li>`
    : `<li class="${m.by === seat ? 'me' : ''}"><div class="who">${esc(m.name)}</div>${esc(m.text)}</li>`).join('') || '<li class="small">Trash talk goes here.</li>'}</ul>
    <form class="form" id="chatf"><input id="chatin" maxlength="2000" placeholder="Say something" autocomplete="off"><button>Send</button></form>`;
  if (ui.tab === 'words') {
    const live = words.filter((w) => !w.struck), struck = words.filter((w) => w.struck);
    return `<p class="small">Play any of these (spaces dropped: CONCHYJOE; hyphen tiles optional: SIP-SIP or SIPSIP) for +${series.bonus ?? L.DEFAULT_BAHAMIAN_BONUS} a word. Both of you can add. Nothing gets deleted; it gets struck.</p>
    <form class="form" id="wordf"><input id="wordin" maxlength="60" placeholder="word" autocomplete="off"><input id="meanin" maxlength="140" placeholder="meaning (optional)" autocomplete="off"><button>Add</button></form>
    <ul>${live.map((w) => `<li class="word"><b>${esc(w.text)}</b> ${w.meaning ? '· ' + esc(w.meaning) : ''}<div class="small">${w.by === 'starter' ? "starter list, Claude's gloss" : 'added by ' + esc(w.byName || '')} · <a href="#" data-strike="${esc(w.key)}">strike</a></div></li>`).join('')}
    ${struck.map((w) => `<li class="word struck"><b>${esc(w.text)}</b> ${w.meaning ? '· ' + esc(w.meaning) : ''}<div class="small">struck by ${esc(w.struck.name)}, ${new Date(w.struck.at).toLocaleDateString()} · <a href="#" data-unstrike="${esc(w.key)}">restore</a></div></li>`).join('')}</ul>`;
  }
  if (ui.tab === 'moves') return `<ul>${game.moves.slice().reverse().map((m) => `<li>${moveText(m)}<div class="small">${new Date(m.at).toLocaleString()}</div></li>`).join('') || '<li class="small">No moves yet.</li>'}</ul>`;
  if (ui.tab === 'record') {
    const rec = series.record || [];
    const w = [0, 0]; let d = 0;
    for (const r of rec) r.winner === -1 ? d++ : w[r.winner]++;
    return `<p><b>${esc(name(0))} ${w[0]} · ${esc(name(1))} ${w[1]}</b>${d ? ` · draws ${d}` : ''}</p>
    <ul>${rec.slice().reverse().map((r) => `<li>${new Date(r.at).toLocaleDateString()}: ${esc(name(0))} ${r.scores[0]}, ${esc(name(1))} ${r.scores[1]} · ${r.winner === -1 ? 'draw' : esc(name(r.winner)) + ' won'}${r.endedBy === 'resigned' ? ' (resignation)' : ''}${r.best ? `<div class="small">best play: ${esc(name(r.best.seat))}, ${esc(r.best.word)} for ${r.best.score}</div>` : ''}</li>`).join('') || '<li class="small">Posterity awaits.</li>'}</ul>`;
  }
  return `<p class="small">Your seat link (save it to your home screen):<br>${esc(link(seat))}</p>
    <p class="small">Their seat link:<br>${esc(link(1 - seat))}</p>
    <p class="small">Premiums: 2L/3L double or triple a letter, 2W/3W the word. All seven tiles in one go: Junkanoo, +${L.FULL_RACK_BONUS}. Two hyphen tiles are in the bag, worth ${L.TILES['-'][1]} each. Six scoreless turns in a row ends the game.</p>
    ${game.status === 'active' ? '<p><button class="warn" id="resign">Resign this game</button></p>' : ''}`;
}

// ---------- events ----------
function wire() {
  $('#board').onclick = (e) => {
    const c = e.target.closest('.cell'); if (!c) return;
    const i = +c.dataset.i;
    const k = ui.pending.findIndex((p) => p.i === i);
    if (k >= 0) { ui.pending.splice(k, 1); return render(); }
    if (game.board[i] || ui.sel == null || game.status !== 'active') return;
    const t = ui.rack.find((x) => x.id === ui.sel);
    const put = (l) => { ui.pending.push({ i, l, blank: t.l === '?', id: t.id }); ui.sel = nextFree(); render(); };
    if (t.l === '?') pickLetter(put); else put(t.l);
  };
  $('#rack').onclick = (e) => {
    const r = e.target.closest('.rtile'); if (!r) return;
    const id = r.dataset.id;
    if (ui.swap) { ui.swap.has(id) ? ui.swap.delete(id) : ui.swap.add(id); return render(); }
    const k = ui.pending.findIndex((p) => p.id === id);
    if (k >= 0) { ui.pending.splice(k, 1); ui.sel = id; return render(); }
    ui.sel = ui.sel === id ? null : id; render();
  };
  const on = (id, fn) => { const b = $('#' + id); if (b) b.onclick = fn; };
  on('play', () => act((g) => L.play(g, seat, ui.pending.map(({ i, l, blank }) => ({ i, l, blank })), liveList(), { bonus: series.bonus })));
  on('recall', () => { ui.pending = []; render(); });
  on('shuffle', () => { L.shuffle(ui.rack); render(); });
  on('pass', () => confirmThen('Pass this turn?', () => act((g) => L.pass(g, seat))));
  on('swap', () => {
    if (!ui.swap) { ui.pending = []; ui.swap = new Set(); return render(); }
    if (!ui.swap.size) { ui.swap = null; return render(); }
    const letters = ui.rack.filter((t) => ui.swap.has(t.id)).map((t) => t.l);
    ui.swap = null; act((g) => L.swap(g, seat, letters));
  });
  on('zoom', () => { ui.zoom = !ui.zoom; render(); });
  on('challenge', () => act((g) => L.challenge(g, seat), `⚑ ${name(seat)} called shenanigans on ${game.moves.at(-1).words[0].text}`));
  on('drop', () => act((g) => L.dropChallenge(g), `${name(seat)} dropped the challenge`));
  on('stand', () => act((g) => L.dropChallenge(g), `${name(seat)} says it stands`));
  on('takeback', () => act((g) => L.takeBack(g, seat), `${name(seat)} took back ${game.moves.at(-1).words[0].text}`));
  on('resign', () => confirmThen('Resign this game? It goes in the record.', () => act((g) => L.resign(g, seat), `${name(seat)} resigned`)));
  on('rematch', rematch);
  on('share', async () => {
    const url = link(1 - seat);
    try { if (navigator.share) await navigator.share({ title: 'Chickcharney', text: 'Your seat. Save it to your home screen.', url }); else { await navigator.clipboard.writeText(url); toast('Copied.'); } } catch {}
  });
  document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => { ui.tab = b.dataset.tab; render(); }));
  const cf = $('#chatf');
  if (cf) cf.onsubmit = (e) => { e.preventDefault(); const t = $('#chatin').value.trim(); $('#chatin').value = ''; if (t) store.sendChat(sid, gid, { by: seat, name: name(seat), text: t, at: Date.now() }); };
  const wf = $('#wordf');
  if (wf) wf.onsubmit = (e) => {
    e.preventDefault();
    const text = $('#wordin').value.trim(), key = L.wordKey(text);
    if (key.replace(/-/g, '').length < 2) return toast('Two letters at least.');
    const old = words.find((w) => w.key === key);
    if (old && !old.struck) return toast('Already on the list.');
    const meaning = $('#meanin').value.trim(); $('#wordin').value = ''; $('#meanin').value = '';
    store.putWord(sid, { key, text, meaning, by: seat, byName: name(seat), at: Date.now() });
    store.sendChat(sid, gid, { kind: 'sys', text: `${name(seat)} added ${text} to the Bahamian list`, at: Date.now() });
  };
  document.querySelectorAll('[data-strike]').forEach((a) => (a.onclick = (e) => {
    e.preventDefault(); const w = words.find((x) => x.key === a.dataset.strike);
    confirmThen(`Strike ${w.text}? It stays visible, struck, with your name and the date.`, () =>
      store.putWord(sid, { ...w, struck: { by: seat, name: name(seat), at: Date.now() } }));
  }));
  document.querySelectorAll('[data-unstrike]').forEach((a) => (a.onclick = (e) => {
    e.preventDefault(); const w = words.find((x) => x.key === a.dataset.unstrike);
    const { struck, ...rest } = w;
    store.putWord(sid, { ...rest, restored: { by: seat, name: name(seat), at: Date.now(), was: struck } });
  }));
}

function nextFree() {
  const used = new Set(ui.pending.map((p) => p.id));
  return ui.rack.find((t) => !used.has(t.id))?.id ?? null;
}

async function act(fn, sys) {
  if (ui.busy) return; ui.busy = true;
  try {
    await store.txGame(sid, gid, (g) => fn(g));
    if (sys) store.sendChat(sid, gid, { kind: 'sys', text: sys, at: Date.now() });
  } catch (e) { toast(e.message || String(e)); }
  finally { ui.busy = false; }
}

async function rematch() {
  const prev = game;
  const n = (series.n || 1) + 1, next = 'g' + n;
  const won = await store.txSeries(sid, (s) => {
    if (s.current !== gid) return false;
    s.current = next; s.n = n; return true;
  });
  if (!won) return;
  const g = L.newGame();
  // Loser deals first next time; after a draw, whoever didn't start last time.
  g.turn = prev.winner === -1 ? 1 - (prev.moves[0]?.seat ?? 0) : 1 - prev.winner;
  await store.setGame(sid, next, g);
}

function pickLetter(cb) {
  const o = $('#overlay');
  o.innerHTML = `<div class="picker"><h3>Blank tile: which letter?</h3>${'ABCDEFGHIJKLMNOPQRSTUVWXYZ-'.split('').map((l) => `<button data-l="${l}">${l}</button>`).join('')}</div>`;
  o.hidden = false;
  o.onclick = (e) => { const b = e.target.closest('button'); o.hidden = true; if (b) cb(b.dataset.l); };
}

function confirmThen(msg, fn) {
  const o = $('#overlay');
  o.innerHTML = `<div class="card confirm"><p>${esc(msg)}</p><div class="actions"><button data-y="1">Yes</button><button class="ghost">No</button></div></div>`;
  o.hidden = false;
  o.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; o.hidden = true; if (b.dataset.y) fn(); };
}
