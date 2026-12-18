// Storage: Firestore when configured, localStorage otherwise (local mode, one device).
// Games are stored as a JSON string in field `s` (Firestore can't hold nested arrays).

const FB = 'https://www.gstatic.com/firebasejs/13.5.1/';
export const newId = (n = 20) => {
  const a = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map((x) => a[x % a.length]).join('');
};

export async function makeStore(config) {
  return config ? fireStore(config) : localStore();
}

// ---------- local mode ----------
function localStore() {
  const subs = new Map(); // key -> Set(cb)
  const read = (k) => { const v = localStorage.getItem('cc:' + k); return v ? JSON.parse(v) : null; };
  const write = (k, v) => { localStorage.setItem('cc:' + k, JSON.stringify(v)); fire(k); };
  const fire = (k) => {
    for (const [key, set] of subs) if (k === key || k.startsWith(key + '/')) for (const cb of set) cb();
  };
  addEventListener('storage', (e) => e.key && e.key.startsWith('cc:') && fire(e.key.slice(3)));
  const watch = (key, get, cb) => {
    const run = () => cb(get());
    if (!subs.has(key)) subs.set(key, new Set());
    subs.get(key).add(run); run();
    return () => subs.get(key).delete(run);
  };
  const coll = (prefix) => Object.keys(localStorage).filter((k) => k.startsWith('cc:' + prefix + '/'))
    .map((k) => JSON.parse(localStorage.getItem(k)));
  return {
    mode: 'local',
    async getSeries(sid) { return read('series/' + sid); },
    async setSeries(sid, v) { write('series/' + sid, v); },
    async getGame(sid, gid) { return read(`game/${sid}/${gid}`); },
    async setGame(sid, gid, v) { write(`game/${sid}/${gid}`, v); },
    watchSeries: (sid, cb) => watch('series/' + sid, () => read('series/' + sid), cb),
    watchGame: (sid, gid, cb) => watch(`game/${sid}/${gid}`, () => read(`game/${sid}/${gid}`), cb),
    watchWords: (sid, cb) => watch('words/' + sid, () => coll('words/' + sid), cb),
    watchChat: (sid, gid, cb) => watch(`chat/${sid}/${gid}`, () => coll(`chat/${sid}/${gid}`).sort((a, b) => a.at - b.at), cb),
    async txGame(sid, gid, fn) { const k = `game/${sid}/${gid}`; const v = read(k); const out = fn(v); write(k, v); return out; },
    async txSeries(sid, fn) { const k = 'series/' + sid; const v = read(k); const out = fn(v); write(k, v); return out; },
    async putWord(sid, w) { write(`words/${sid}/${w.key}`, w); },
    async sendChat(sid, gid, m) { write(`chat/${sid}/${gid}/${newId(8)}`, m); },
  };
}

// ---------- Firestore ----------
async function fireStore(config) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  await A.signInAnonymously(auth);
  let db;
  try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache() }); }
  catch { db = F.getFirestore(app); }
  const sDoc = (sid) => F.doc(db, 'series', sid);
  const gDoc = (sid, gid) => F.doc(db, 'series', sid, 'games', gid);
  const unpackG = (snap) => (snap.exists() ? JSON.parse(snap.data().s) : null);
  const packG = (g) => ({ s: JSON.stringify(g), turn: g.turn, status: g.status, v: g.v || 0 });
  return {
    mode: 'firebase',
    async getSeries(sid) { const s = await F.getDoc(sDoc(sid)); return s.exists() ? s.data() : null; },
    async setSeries(sid, v) { await F.setDoc(sDoc(sid), v); },
    async getGame(sid, gid) { return unpackG(await F.getDoc(gDoc(sid, gid))); },
    async setGame(sid, gid, g) { await F.setDoc(gDoc(sid, gid), packG(g)); },
    watchSeries: (sid, cb) => F.onSnapshot(sDoc(sid), (s) => cb(s.exists() ? s.data() : null)),
    watchGame: (sid, gid, cb) => F.onSnapshot(gDoc(sid, gid), (s) => cb(unpackG(s))),
    watchWords: (sid, cb) => F.onSnapshot(F.collection(db, 'series', sid, 'words'), (q) => cb(q.docs.map((d) => d.data()))),
    watchChat: (sid, gid, cb) => F.onSnapshot(
      F.query(F.collection(db, 'series', sid, 'games', gid, 'chat'), F.orderBy('at')),
      (q) => cb(q.docs.map((d) => d.data()))),
    async txGame(sid, gid, fn) {
      return F.runTransaction(db, async (t) => {
        const snap = await t.get(gDoc(sid, gid));
        const g = unpackG(snap);
        const out = fn(g);
        g.v = (g.v || 0) + 1;
        t.set(gDoc(sid, gid), packG(g));
        return out;
      });
    },
    async txSeries(sid, fn) {
      return F.runTransaction(db, async (t) => {
        const snap = await t.get(sDoc(sid));
        const v = snap.data();
        const out = fn(v);
        t.set(sDoc(sid), v);
        return out;
      });
    },
    async putWord(sid, w) { await F.setDoc(F.doc(db, 'series', sid, 'words', w.key), w); },
    async sendChat(sid, gid, m) { await F.addDoc(F.collection(db, 'series', sid, 'games', gid, 'chat'), m); },
  };
}
