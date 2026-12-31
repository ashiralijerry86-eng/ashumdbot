'use strict';
// lib/session-guard.js — session files ka Mongo backup/restore.
//
// Masla (30-12): deploy/restart par Railway ki local files ud jati hain.
// Bot sirf creds.json Mongo se wapas lata hai, baqi session files
// (pre-key, session, sender-key, app-state) local hi rehti hain aur
// har deploy par kho jati hain — number disconnect/logout ho sakta hai,
// khaas kar jab din mein kai deploy hon.
//
// Guard: jo folder mein creds.json hai wo session folder hai. Us ki
// saari files Mongo collection `auth_backup` mein backup hoti hain
// (har 45 second, sirf badli hui files), aur start par jo file local
// na ho wo Mongo se wapas likh di jati hai. Local mojood file kabhi
// overwrite nahi hoti (wo nayi ho sakti hai).
//
// Saath mein har socket ke band hone ka code log hota hai taake pata
// chale WhatsApp ne logout kiya (401/403) ya aam disconnect tha.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COLLECTION = 'auth_backup';
const MAX_FILE = 2 * 1024 * 1024;
const hashCache = new Map();
const statCache = new Map(); // key -> 'mtimeMs:size' (badli na ho to file parho hi mat)
let started = false;
let colPromise = null;

function mask(n) {
  const s = String(n || '').replace(/[^0-9]/g, '');
  return s.length > 6 ? s.slice(0, 4) + '***' + s.slice(-2) : (s || '?');
}
function diag() {
  if (!global.__queenVvDiag) global.__queenVvDiag = {};
  return global.__queenVvDiag;
}
function safeName(name) {
  return /^[A-Za-z0-9._-]+$/.test(name) && !name.includes('..');
}
function sessionDirs(base) {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const dir = path.join(base, e.name);
    try { if (fs.existsSync(path.join(dir, 'creds.json'))) out.push(e.name); } catch (_) {}
  }
  return out;
}

async function backupDir(col, base, dirName) {
  const dir = path.join(base, dirName);
  let files = [];
  try { files = await fs.promises.readdir(dir); } catch (_) { return 0; }
  let saved = 0;
  for (const file of files) {
    if (!safeName(file)) continue;
    const full = path.join(dir, file);
    try {
      const st = await fs.promises.stat(full);
      if (!st.isFile() || st.size > MAX_FILE) continue;
      const key = dirName + '/' + file;
      // Speed: file badli nahi (mtime+size wahi) to parhna/hash dono skip.
      // Pehle har 45s saari session files sync parh kar bot rukta tha.
      const stamp = st.mtimeMs + ':' + st.size;
      if (statCache.get(key) === stamp) continue;
      const data = await fs.promises.readFile(full, 'utf8');
      const hash = crypto.createHash('sha1').update(data).digest('hex');
      if (hashCache.get(key) === hash) { statCache.set(key, stamp); continue; }
      await col.updateOne(
        { _id: key },
        { $set: { dir: dirName, file, data, updatedAt: Date.now() } },
        { upsert: true }
      );
      hashCache.set(key, hash);
      statCache.set(key, stamp);
      saved++;
    } catch (_) {}
  }
  return saved;
}

async function restoreAll(col, base) {
  let restored = 0;
  let docs = [];
  try { docs = await col.find({}).toArray(); } catch (_) { return 0; }
  for (const doc of docs) {
    if (!doc || !safeName(String(doc.dir || '')) || !safeName(String(doc.file || ''))) continue;
    if (typeof doc.data !== 'string' || doc.data.length > MAX_FILE) continue;
    const dir = path.join(base, doc.dir);
    const full = path.join(dir, doc.file);
    try {
      if (fs.existsSync(full)) continue; // local file nayi ho sakti hai
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(full, doc.data);
      restored++;
    } catch (_) {}
  }
  return restored;
}

async function getCollection() {
  if (!colPromise) {
    colPromise = (async () => {
      const config = require('../config');
      const { MongoClient } = require('mongodb');
      const client = new MongoClient(config.MONGODB_URL, { serverSelectionTimeoutMS: 8000 });
      await client.connect();
      return client.db(config.DB_NAME || 'queen').collection(COLLECTION);
    })().catch((e) => { colPromise = null; throw e; });
  }
  return colPromise;
}

async function backupAll(base) {
  const col = await getCollection();
  let total = 0;
  for (const dirName of sessionDirs(base)) total += await backupDir(col, base, dirName);
  if (total) console.log('[SESSION-GUARD] session files Mongo backup:', total);
  diag().sessionBackupAt = Date.now();
  return total;
}


// Owner naam migration: purani saved settings mein OWNER_NAME QUEEN reh gaya
// tha, is liye CONNECTED message aur .owner par QUEEN show hota tha.
// Start par har collection mein jahan OWNER_NAME save hai, 𝗔𝗦𝗛𝗨 kar do.
async function migrateOwnerName() {
  try {
    const config = require('../config');
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(config.MONGODB_URL, { serverSelectionTimeoutMS: 8000 });
    await client.connect();
    const db = client.db(config.DB_NAME || 'queen');
    let total = 0;
    for (const info of await db.listCollections().toArray()) {
      const col = db.collection(info.name);
      for (const field of ['OWNER_NAME', 'settings.OWNER_NAME', 'config.OWNER_NAME', 'userConfig.OWNER_NAME']) {
        try {
          const r = await col.updateMany(
            { [field]: { $exists: true, $ne: '𝗔𝗦𝗛𝗨' } },
            { $set: { [field]: '𝗔𝗦𝗛𝗨' } }
          );
          total += r.modifiedCount || 0;
        } catch (_) {}
      }
    }
    if (total) console.log('[OWNER-NAME] purana owner naam 𝗔𝗦𝗛𝗨 kiya, docs:', total);
    diag().ownerNameMigrated = total;
    await client.close();
  } catch (e) {
    console.warn('[OWNER-NAME] migration fail:', e && e.message);
  }
}

function start() {
  if (started) return;
  started = true;
  const base = process.cwd();
  migrateOwnerName();
  (async () => {
    try {
      const col = await getCollection();
      const restored = await restoreAll(col, base);
      if (restored) console.log('[SESSION-GUARD] Mongo se session files wapas:', restored);
      diag().sessionRestored = restored;
    } catch (e) {
      console.warn('[SESSION-GUARD] restore fail:', e && e.message);
    }
    const run = () => backupAll(base).catch((e) => console.warn('[SESSION-GUARD] backup fail:', e && e.message));
    setTimeout(run, 20000).unref?.();
    setInterval(run, 45000).unref?.();
  })();
}

// Socket band hone ki wajah log karo: 401/403 = WhatsApp ne logout
// kiya (dobara pair), baqi code = aam disconnect (khud reconnect).
function watch(sock) {
  try {
    if (!sock || !sock.ev || sock.__sessionGuard) return;
    sock.__sessionGuard = true;
    sock.ev.on('connection.update', (u) => {
      if (!u || u.connection !== 'close') return;
      const code = u.lastDisconnect && u.lastDisconnect.error
        && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
      const me = sock.authState && sock.authState.creds && sock.authState.creds.me;
      const num = mask((me && me.id) || (sock.user && sock.user.id));
      const registered = !!(sock.authState && sock.authState.creds && sock.authState.creds.registered);
      if (!registered) return;
      console.log('[SESSION] number band:', num, 'code:', code || '?',
        (code === 401 || code === 403) ? '(WhatsApp logout — dobara pair)' : '(disconnect — reconnect hoga)');
      const d = diag();
      if (!Array.isArray(d.sessionCloses)) d.sessionCloses = [];
      d.sessionCloses.push({ num, code: code || null, at: Date.now() });
      if (d.sessionCloses.length > 20) d.sessionCloses = d.sessionCloses.slice(-20);
      // Band hote hi backup, taake aakhri halat mehfooz rahe
      backupAll(process.cwd()).catch(() => {});
    });
  } catch (_) {}
}

module.exports = { start, watch, backupDir, restoreAll, sessionDirs };
