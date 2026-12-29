// lib/vv.js — Ashu-MD ki .vv/.vv2/.antivv command Queen-MD mein copy.
//
// Ashu-MD mein ye is liye chalta hai: cache listener socket bante hi,
// main message handler se PEHLE lag jata hai (main.js: extras-hooks
// attach, phir messages.upsert handler). View-once aate hi media
// download karke cache (memory + disk) mein save ho jati hai, is se
// pehle ke handler wrapper utaare. Queen mein listener command ke
// waqt lagta tha — index pehle hi wrapper utaar chuka hota tha, cache
// hamesha khaali (cache:miss). Ab lib/vv-preload.js panel.js se bot
// start hote hi har socket par attach() pehle laga deta hai.
//
//   .vv       -> media usi chat mein wapas
//   .vv2      -> media sirf apne inbox (Message yourself) mein
//   .antivv on-> har view-once khud owner ke DM/inbox mein save
const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage, downloadMediaMessage } = require('@whiskeysockets/baileys');

const WRAPPERS = ['viewOnceMessageV2', 'viewOnceMessageV2Extension', 'viewOnceMessage'];
const OTHER_WRAPPERS = ['ephemeralMessage', 'documentWithCaptionMessage', 'editedMessage', 'deviceSentMessage'];
const MEDIA_RE = /^(image|video|audio)Message$/;

const unwrap = (message) => {
  let msg = message || {};
  let viewOnce = false;
  for (let i = 0; i < 8 && msg; i++) {
    let inner = null;
    for (const k of WRAPPERS) if (msg[k] && msg[k].message) { inner = msg[k].message; viewOnce = true; break; }
    if (!inner) for (const k of OTHER_WRAPPERS) if (msg[k] && msg[k].message) { inner = msg[k].message; break; }
    if (!inner) break;
    msg = inner;
  }
  return { msg: msg || {}, viewOnce };
};
const mediaTypeOf = (msg) => Object.keys(msg || {}).find(k => MEDIA_RE.test(k));

// Recursive search: view-once kisi bhi gehrai/shape mein ho —
// viewOnceMessage/V2/V2Extension, ephemeral, deviceSentMessage,
// futureProofMessage, ya seedha imageMessage.viewOnce=true (naya WA format).
function findMedia(message) {
  let found = null;
  const walk = (node, vo, depth) => {
    if (found || !node || typeof node !== 'object' || depth > 10) return;
    for (const k of Object.keys(node)) {
      if (found) return;
      if (k === 'contextInfo' || k === 'quotedMessage' || k === 'messageContextInfo') continue;
      const v = node[k];
      if (!v || typeof v !== 'object') continue;
      if (MEDIA_RE.test(k)) {
        found = { type: k, media: v, viewOnce: vo || v.viewOnce === true || v.viewOnce === 1 };
        return;
      }
      const isVoWrap = WRAPPERS.includes(k) || /viewOnce/i.test(k);
      if (v.message && typeof v.message === 'object') walk(v.message, vo || isVoWrap, depth + 1);
      else if (/Message$/.test(k)) walk(v, vo || isVoWrap, depth + 1);
    }
  };
  walk(message, false, 0);
  return found;
}
const topKeys = (m) => Object.keys(m || {}).filter(k => k !== 'messageContextInfo').join('+') || 'none';

const findCtx = (message) => {
  const { msg } = unwrap(message);
  for (const k of Object.keys(msg)) {
    const v = msg[k];
    if (v && typeof v === 'object' && v.contextInfo && (v.contextInfo.stanzaId || v.contextInfo.quotedMessage)) return v.contextInfo;
  }
  return {};
};

const ownerJid = (conn) => String((conn.user && conn.user.id) || '').split(':')[0].split('@')[0] + '@s.whatsapp.net';
const connNumber = (conn) => String(conn?.user?.id || '').split(':')[0].split('@')[0].replace(/[^0-9]/g, '');

async function streamToBuffer(src, kind) {
  const stream = await downloadContentFromMessage(src, kind);
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  return Buffer.concat(chunks);
}

// ───────── diagnostics (screenshot se wajah saaf pata chale) ─────────
const DIAG_DEFAULTS = { seen: 0, vvSeen: 0, dlOk: 0, dlFail: 0, attached: 0, lastErr: '' };
if (!global.__queenVvDiag) global.__queenVvDiag = {};
for (const [k, v] of Object.entries(DIAG_DEFAULTS)) if (!Number.isFinite(global.__queenVvDiag[k]) && k !== 'lastErr') global.__queenVvDiag[k] = v;
if (typeof global.__queenVvDiag.lastErr !== 'string') global.__queenVvDiag.lastErr = '';
const diag = () => { const d = global.__queenVvDiag || (global.__queenVvDiag = {});
  for (const k of ['seen','vvSeen','dlOk','dlFail','attached']) if (!Number.isFinite(d[k])) d[k] = 0;
  return d; };
const DIAG_FILE = path.join(process.cwd(), 'store', 'vv-diag.json');
let diagTimer = null;
function diagWrite() {
  if (diagTimer) return;
  diagTimer = setTimeout(() => { diagTimer = null;
    try { fs.mkdirSync(path.dirname(DIAG_FILE), { recursive: true });
      fs.writeFileSync(DIAG_FILE, JSON.stringify({ ...diag(), cache: global.__queenVoCache ? global.__queenVoCache.size : 0, at: Date.now() }));
    } catch (_) {}
  }, 300);
}
const diagStr = () => { const d = diag(); const n=(x)=>Number.isFinite(x)?x:0; return `seen:${n(d.seen)} vv:${n(d.vvSeen)} ok:${n(d.dlOk)} fail:${n(d.dlFail)} att:${n(d.attached)} keys:${d.ring || d.lastKeys || '-'}` + (d.lastErr ? ` err:${d.lastErr}` : ''); };

// ───────── view-once cache (memory + disk) — Ashu-MD extras-hooks jaisa ─────────
const VO_MAX_ITEMS = 30, VO_MAX_BYTES = 80 * 1024 * 1024;
if (!global.__queenVoCache) global.__queenVoCache = new Map();
const VO_DIR = path.join(process.cwd(), 'store', 'vo-cache');
const safeId = (id) => String(id || '').replace(/[^A-Za-z0-9_-]/g, '');

function voPut(id, item) {
  const c = global.__queenVoCache;
  c.set(id, item);
  // Cache 27 sessions ki normal media se bhar kar view-once ko evict kar
  // deta tha (cache:miss(30), vvSeen:0). Normal media ki cap alag aur
  // chhoti; eviction mein normal pehle, view-once sab se aakhir mein.
  const evictOne = (voOnly) => {
    for (const [k, v] of c) { if (!!v.isVO === voOnly) { c.delete(k); return true; } }
    return false;
  };
  let normal = 0, total = 0;
  for (const v of c.values()) { total += v.buffer.length; if (!v.isVO) normal++; }
  while (normal > 10) { if (!evictOne(false)) break; normal--; }
  total = 0; for (const v of c.values()) total += v.buffer.length;
  while (c.size > VO_MAX_ITEMS || total > VO_MAX_BYTES) {
    const before = c.size;
    if (!evictOne(false) && !evictOne(true)) break;
    if (c.size === before) break;
    total = 0; for (const v of c.values()) total += v.buffer.length;
  }
  try {
    fs.mkdirSync(VO_DIR, { recursive: true });
    const safe = safeId(id);
    if (!safe) return;
    fs.writeFileSync(path.join(VO_DIR, safe + '.bin'), item.buffer);
    fs.writeFileSync(path.join(VO_DIR, safe + '.json'),
      JSON.stringify({ kind: item.kind, type: item.type, mimetype: item.mimetype, caption: item.caption, ptt: !!item.ptt, from: item.from, chat: item.chat, session: item.session || '', isVO: !!item.isVO, ts: item.ts || Date.now() }));
    const files = fs.readdirSync(VO_DIR).filter(f => f.endsWith('.json'))
      .map(f => ({ f, t: fs.statSync(path.join(VO_DIR, f)).mtimeMs })).sort((a, b) => a.t - b.t);
    while (files.length > 60) {
      const x = files.shift().f.replace('.json', '');
      for (const e of ['.json', '.bin']) { try { fs.rmSync(path.join(VO_DIR, x + e)); } catch (_) {} }
    }
  } catch (_) {}
}
function voDiskGet(id) {
  try {
    const safe = safeId(id);
    if (!safe) return null;
    const meta = JSON.parse(fs.readFileSync(path.join(VO_DIR, safe + '.json'), 'utf8'));
    const buffer = fs.readFileSync(path.join(VO_DIR, safe + '.bin'));
    if (!buffer.length) return null;
    return { ...meta, buffer };
  } catch (_) { return null; }
}
const getViewOnce = (id) => (id && global.__queenVoCache.get(id)) || voDiskGet(id) || null;
const voGet = getViewOnce;
// JID normalize: device suffix hatao, sirf number+server rakho
const normJid = (j) => { const s = String(j || ''); const [user, server] = s.split('@'); return user.split(':')[0] + (server ? '@' + server : ''); };
// Cache lookup kai keys se: stanzaId, quoted id, participant ke saath wale variants
function cacheLookup(ids) {
  for (const id of ids || []) { if (!id) continue; const hit = getViewOnce(String(id)); if (hit?.buffer?.length) return hit; }
  return null;
}
// Fallback sirf tab jab quoted stanzaId hi na mile: usi session +
// usi chat ki 2 minute ke andar wali asli view-once. StanzaId ho to
// exact match hi chalega, warna ghalat photo ja sakti hai.
function cacheFallbackChat(chat, kindWanted, session) {
  const want = normJid(chat);
  const now = Date.now(); let best = null;
  const consider = (it) => {
    if (!it?.buffer?.length) return;
    // Session tag ho to sirf usi paired number ki media (privacy + sahi
    // item). Chat JID LID/phone mein badal sakta hai, is liye same
    // session mein chat mismatch par bhi latest media chalegi.
    if (!it.isVO) return;
    if (!session || it.session !== session) return;
    const chatMatch = want && normJid(it.chat) === want;
    if (!chatMatch) return;
    if (kindWanted && it.kind !== kindWanted) return;
    if (!it.ts || now - it.ts > 2 * 60 * 1000) return;
    const score = (it.isVO ? 4 : 0) + (chatMatch ? 2 : 0) + (kindWanted && it.kind === kindWanted ? 1 : 0);
    if (!best || score > best.score || (score === best.score && (it.ts || 0) > (best.it.ts || 0))) best = { it, score };
  };
  for (const it of global.__queenVoCache.values()) consider(it);
  if (!best) { // disk scan (restart ke baad memory khaali ho sakti hai)
    try {
      for (const f of fs.readdirSync(VO_DIR).filter(x => x.endsWith('.json'))) {
        try { const meta = JSON.parse(fs.readFileSync(path.join(VO_DIR, f), 'utf8'));
          if (!meta.isVO) continue;
          if (!session || meta.session !== session) continue;
          if (normJid(meta.chat) !== want) continue;
          const buffer = fs.readFileSync(path.join(VO_DIR, f.replace('.json', '.bin')));
          consider({ ...meta, buffer });
        } catch (_) {}
      }
    } catch (_) {}
  }
  return best ? best.it : null;
}

// ───────── .antivv setting (per paired number, file mein save) ─────────
const ANTIVV_FILE = path.join(process.cwd(), 'store', 'antivv.json');
function antivvLoad() { try { return JSON.parse(fs.readFileSync(ANTIVV_FILE, 'utf8')); } catch (_) { return {}; } }
function antivvGet(num) { const v = antivvLoad()[String(num || '').replace(/[^0-9]/g, '')]; return v !== false; } // default ON har paired number ke liye
function antivvSet(num, on) {
  const all = antivvLoad();
  const k = String(num || '').replace(/[^0-9]/g, '');
  all[k] = on ? true : false; // off bhi save, warna default ON phir chal jayega
  try { fs.mkdirSync(path.dirname(ANTIVV_FILE), { recursive: true }); fs.writeFileSync(ANTIVV_FILE, JSON.stringify(all)); } catch (_) {}
  return !!all[k];
}

// Message ki gehri copy (Buffer mehfooz) — index baad mein asal message
// ka wrapper utaar de to bhi hamari copy asli rahe.
function cloneMsg(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 10) return obj;
  if (Buffer.isBuffer(obj)) return Buffer.from(obj);
  if (obj instanceof Uint8Array) return Buffer.from(obj);
  if (Array.isArray(obj)) return obj.map(v => cloneMsg(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = cloneMsg(v, depth + 1);
  return out;
}

const maskNum = (n) => { const s = String(n || '').replace(/[^0-9]/g, ''); return s.length > 6 ? s.slice(0, 4) + '***' + s.slice(-2) : (s || '?'); };
function sessDiag(conn) {
  const d = diag();
  if (!d.sessions || typeof d.sessions !== 'object') d.sessions = {};
  const k = maskNum(connNumber(conn || {}));
  if (!d.sessions[k]) d.sessions[k] = { seen: 0, media: 0, vv: 0, ok: 0, lastMediaKeys: '', lastKeys: '' };
  return d.sessions[k];
}

async function cacheViewOnce(mek) {
  if (!mek || !mek.message || !mek.key?.id) return null;
  diag().lastKeys = topKeys(mek.message);
  const f = findMedia(mek.message);
  if (!f) return null;
  const { type, media } = f;
  const viewOnce = f.viewOnce;
  // Media shape diag: sirf key NAAM, content nahi. vv:0 ki wajah
  // shape hai ya session identity, is se saaf hoga.
  const shape = topKeys(mek.message) + '>' + type + '(vo:' + (viewOnce ? 1 : 0) + ',' + Object.keys(media || {}).join('+') + ')';
  diag().lastMediaKeys = shape.slice(0, 200);
  const sd = sessDiag(mek.__conn); sd.media++; sd.lastMediaKeys = shape.slice(0, 200);
  if (viewOnce) { diag().vvSeen++; sd.vv++; }
  // Sirf asli view-once cache karo. Normal media cache karne se
  // fallback purani/ghalat photo utha leta tha (pair page wali).
  if (!viewOnce) return null;
  const already = getViewOnce(mek.key.id);
  if (already?.buffer?.length) return already;
  const kind = type.replace('Message', '');
  let buffer = null;
  try { buffer = await streamToBuffer(media, kind); }
  catch (e) { diag().lastErr = 'stream:' + String(e.message || e).slice(0, 50); }
  if (!buffer?.length) {
    // Ashu-MD wala reupload tareeqa (expired link sender se dobara mangta hai)
    try {
      buffer = await downloadMediaMessage(
        { key: mek.key, message: { [type]: media } },
        'buffer', {}, { reuploadRequest: mek.__conn?.updateMediaMessage, logger: console }
      );
    } catch (e) { diag().lastErr = 'reupload:' + String(e.message || e).slice(0, 50); }
  }
  if (!buffer?.length) { diag().dlFail++; diagWrite(); return null; }
  diag().dlOk++; sessDiag(mek.__conn).ok++; diagWrite();
  const item = {
    buffer, kind, type, mimetype: media.mimetype, caption: media.caption || '',
    ptt: !!media.ptt, isVO: viewOnce, ts: Date.now(), session: connNumber(mek.__conn || {}), from: mek.key.participant || mek.key.remoteJid, chat: mek.key.remoteJid,
  };
  voPut(mek.key.id, item);
  console.log('[VV-CACHE] saved', type, mek.key.id);
  return item;
}

// .antivv on -> har view-once aate hi owner ke DM/inbox mein khud aa jaye
async function autoForwardViewOnce(conn, mek, item) {
  try {
    if (!item || !item.isVO || !antivvGet(connNumber(conn))) return;
    if (!global.__queenAntivvSent) global.__queenAntivvSent = new Map();
    const akey = connNumber(conn) + ':' + mek.key.id;
    if (global.__queenAntivvSent.has(akey)) return;
    global.__queenAntivvSent.set(akey, Date.now());
    for (const [k,t] of global.__queenAntivvSent) if (Date.now()-t > 10*60*1000) global.__queenAntivvSent.delete(k);
    const owner = ownerJid(conn);
    const who = String(item.from || '').split('@')[0].split(':')[0];
    const cap = `👁️ *VIEW ONCE SAVED*\n👤 From: ${who}${item.caption ? '\n📝 ' + item.caption : ''}\n> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ 𝙌𝙐𝙀𝙀𝙉🦋-MD ⚡*`;
    if (item.kind === 'image') await conn.sendMessage(owner, { image: item.buffer, caption: cap });
    else if (item.kind === 'video') await conn.sendMessage(owner, { video: item.buffer, caption: cap, mimetype: item.mimetype || 'video/mp4' });
    else { await conn.sendMessage(owner, { text: cap }); await conn.sendMessage(owner, { audio: item.buffer, mimetype: item.mimetype || 'audio/mp4', ptt: !!item.ptt }); }
    console.log('[ANTIVV] saved to inbox', mek.key.id);
  } catch (e) { console.warn('[ANTIVV] failed:', e && e.message); }
}

// Ashu-MD extras-hooks attach() jaisa: har socket par messages.upsert
// listener. vv-preload isay socket bante hi laga deta hai (main handler
// se pehle); plugin se bhi bulaya jata hai backup ke tor par.
const attached = new WeakSet();
function attach(conn) {
  try {
    // Dedupe ev par: plugin har command par naya wrapper conn deta hai,
    // asal socket/ev wahi hota hai — warna listener har dafa dohra lagta.
    if (!conn?.ev || attached.has(conn.ev)) return;
    attached.add(conn.ev); diag().attached++; diagWrite();
    conn.ev.on('messages.upsert', ({ messages }) => {
      for (const mek of messages || []) {
        try {
          diag().seen++;
          const d = diag();
          d.lastKeys = topKeys(mek.message);
          const sd = sessDiag(conn); sd.seen++; sd.lastKeys = d.lastKeys;
          d.ring = ((d.ring || '') + '>' + d.lastKeys).slice(-120);
          // Snapshot PEHLE, gehri copy ke saath — index wrapper utaare
          // us se pehle asli view-once hamare paas mehfooz ho.
          const snap = { key: mek.key, message: cloneMsg(mek.message), __conn: conn }; diagWrite();
          cacheViewOnce(snap).then(it => autoForwardViewOnce(conn, mek, it)).catch(() => {});
        } catch (e) { console.warn('[VV-CACHE] hook error:', e && e.message); }
      }
    });
    console.log('[VV-CACHE] listener attached (Ashu-MD style)');
  } catch (e) { console.warn('[VV-CACHE] attach fail:', e.message); }
}
const attachConn = attach;
const cacheIncoming = (mek, conn) => cacheViewOnce({ ...mek, __conn: conn });

// ───────── media nikalna (Ashu-MD obtainMedia: cache > quoted > store > reupload) ─────────
async function obtainMedia(conn, mek, from, quoted, ctxInfo) {
  const reasons = [];
  const stanzaId = (quoted && (quoted.stanzaId || quoted.id)) || ctxInfo.stanzaId;
  const qMessage = (quoted && quoted.message) || ctxInfo.quotedMessage || {};
  const participant = (quoted && quoted.participant) || ctxInfo.participant;

  // 1) cache — kai keys try karo, phir usi chat ki nayi media fallback
  try {
    const qf0 = findMedia(qMessage);
    const kindWanted = qf0 ? qf0.type.replace('Message', '') : null;
    const session = connNumber(conn);
    const cached = cacheLookup([stanzaId, quoted && quoted.id, ctxInfo.stanzaId])
      || (!stanzaId ? cacheFallbackChat(from, kindWanted || (quoted && quoted.mtype ? String(quoted.mtype).replace('Message','') : null), session) : null);
    if (cached && cached.buffer && cached.buffer.length) {
      return { buffer: cached.buffer, kind: cached.kind, type: cached.type, media: { caption: cached.caption, mimetype: cached.mimetype, ptt: cached.ptt }, viaCache: true, isVO: true };
    }
    reasons.push('cache:miss(' + global.__queenVoCache.size + ') ' + diagStr());
  } catch (e) { reasons.push('cache: ' + e.message); }

  const qf = findMedia(qMessage);
  let msg = qf ? { [qf.type]: qf.media } : {};
  let viewOnce = qf ? qf.viewOnce : false;
  let type = qf ? qf.type : undefined;
  // Queen lib/msg m.quoted ko media node bana deta hai (mtype ke saath),
  // quotedMessage mein sirf placeholder reh jata hai -> NOT_MEDIA.
  if (!type && quoted && MEDIA_RE.test(String(quoted.mtype || ''))) {
    type = quoted.mtype; msg = { [type]: quoted }; viewOnce = true;
  }

  // 3) Queen store
  let stored = null;
  if (stanzaId) {
    try {
      const { loadMessage } = require('./store');
      const orig = await loadMessage(stanzaId);
      const rawMsg = orig && (orig.message?.message || orig.message);
      if (rawMsg) {
        const sf = findMedia(rawMsg);
        if (sf) stored = { key: orig.key || orig.message?.key, message: rawMsg, msg: { [sf.type]: sf.media }, type: sf.type, vo: sf.viewOnce };
      }
      if (!stored) reasons.push('store:miss');
    } catch (e) { reasons.push('store:' + String(e.message || e).slice(0, 40)); }
  }
  if (!type && stored) { msg = stored.msg; type = stored.type; }
  if (!type) { const err = new Error('NOT_MEDIA'); err.reasons = reasons; throw err; }
  const isVO = viewOnce || (msg[type] && msg[type].viewOnce === true) || Boolean(stored && stored.vo);
  const kind = type.replace('Message', '');

  const candidates = [];
  if (msg[type]) candidates.push({ label: 'quoted', src: msg[type] });
  if (stored && stored.msg[stored.type]) candidates.push({ label: 'store', src: stored.msg[stored.type] });

  // 2) + 3) seedha download
  for (const c of candidates) {
    try {
      if (!c.src.url && !c.src.directPath) { reasons.push(c.label + ':no-url'); continue; }
      const buffer = await streamToBuffer(c.src, kind);
      if (buffer.length) return { buffer, kind, type, media: c.src, isVO };
      reasons.push(c.label + ':empty');
    } catch (e) { reasons.push(c.label + ': ' + (e.message || e)); }
  }

  // 4) reupload-request ke saath (Ashu-MD wala tareeqa)
  const keyed = [
    stored && stored.key && { key: stored.key, message: stored.message },
    { key: { remoteJid: from, id: stanzaId, participant, fromMe: false }, message: { [type]: msg[type] } },
    { key: { remoteJid: from, id: stanzaId, fromMe: true }, message: { [type]: msg[type] } },
  ].filter(Boolean);
  for (const k of keyed) {
    try {
      const buffer = await downloadMediaMessage(k, 'buffer', {}, { reuploadRequest: conn.updateMediaMessage, logger: console });
      if (buffer && buffer.length) return { buffer, kind, type, media: msg[type] || {}, isVO };
    } catch (e) { reasons.push('reupload: ' + String(e.message || e).slice(0, 60)); }
  }

  const err = new Error('MEDIA_EMPTY');
  err.reasons = reasons;
  throw err;
}

const prettyFrom = (quoted, from) => {
  const p = (quoted && (quoted.sender || quoted.participant)) || '';
  const num = String(p || from).split('@')[0].split(':')[0];
  return String(from).endsWith('@g.us') ? `${num} (group)` : num;
};

// Ashu-MD runVV: .vv usi chat, .vv2 owner inbox
async function runVV(conn, mek, m, { from, reply }, toDM) {
  attach(conn);
  // Dedupe: ek hi command message par do handler chal jayein to
  // photo 2-3 dafa jaati thi. Session+command id+dest ek dafa hi.
  if (!global.__queenVvRan) global.__queenVvRan = new Map();
  const rkey = connNumber(conn) + ':' + (mek?.key?.id || '') + ':' + (toDM ? 'dm' : 'chat');
  if (mek?.key?.id && global.__queenVvRan.has(rkey)) return true;
  if (mek?.key?.id) global.__queenVvRan.set(rkey, Date.now());
  for (const [k,t] of global.__queenVvRan) if (Date.now()-t > 5*60*1000) global.__queenVvRan.delete(k);
  const dest = toDM ? ownerJid(conn) : from;
  const ctxInfo = findCtx(mek.message);
  let quoted = m?.quoted;
  if (!quoted && (ctxInfo.stanzaId || ctxInfo.quotedMessage)) {
    quoted = { stanzaId: ctxInfo.stanzaId, id: ctxInfo.stanzaId, participant: ctxInfo.participant, sender: ctxInfo.participant, message: ctxInfo.quotedMessage || {} };
  }
  if (!quoted || (!quoted.message && !quoted.stanzaId && !ctxInfo.stanzaId)) {
    return reply('*🍁 Kisi view-once photo/video ko reply karke .vv likho.*');
  }
  let got;
  try { got = await obtainMedia(conn, mek, from, quoted, ctxInfo); }
  catch (e) {
    if (e.message === 'NOT_MEDIA') return reply('*❌ Ye view-once ya media message nahi hai (sirf photo/video/audio).*\n[' + (e.reasons || []).join(' | ') + ']');
    return reply('❌ Error fetching vv message:\n[' + (e.reasons || [e.message]).join(' | ') + ']');
  }
  const { buffer, kind, media } = got;
  const caption = (((media && media.caption) || '') + `\n\n👁️ From: ${prettyFrom(quoted, from)}\n> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ 𝙌𝙐𝙀𝙀𝙉🦋-MD ⚡*`).trim();
  let content;
  if (kind === 'image') content = { image: buffer, caption };
  else if (kind === 'video') content = { video: buffer, caption, mimetype: (media && media.mimetype) || 'video/mp4' };
  else content = { audio: buffer, mimetype: (media && media.mimetype) || 'audio/mp4', ptt: Boolean(media && media.ptt) };
  await conn.sendMessage(dest, content, toDM ? {} : { quoted: mek });
  if (toDM && dest !== from) await reply('✅ *View-once aap ke inbox mein bhej di.*');
  return true;
}

// purane plugin helpers (compat — status-save-send ye shape use karta hai)
function extractQuoted(mek, m) {
  const ctx = findCtx(mek?.message);
  const qMessage = ctx.quotedMessage || m?.quoted?.message || {};
  const { msg } = unwrap(qMessage);
  const type = mediaTypeOf(msg) || (msg.conversation !== undefined ? 'conversation' : msg.extendedTextMessage ? 'extendedTextMessage' : '');
  if (!ctx.stanzaId && !type && !m?.quoted) return null;
  const node = type ? (msg[type] || {}) : {};
  const info = {
    type, node,
    caption: node.caption || node.text || (typeof msg.conversation === 'string' ? msg.conversation : '') || '',
    mimetype: node.mimetype || '', ptt: !!node.ptt,
    stanzaId: ctx.stanzaId || m?.quoted?.id || '',
    participant: ctx.participant || '', message: qMessage,
  };
  info.download = async (conn) => {
    const got = await obtainMedia(conn || mek?.__conn || {}, mek, mek?.key?.remoteJid || '', info, ctx);
    info.type = got.type || info.type;
    info.caption = info.caption || got.media?.caption || '';
    info.mimetype = info.mimetype || got.media?.mimetype || '';
    return got.buffer;
  };
  return info;
}
async function sendRetrieved(conn, mek, from, quoted, footer) {
  return runVV(conn, mek, { quoted }, { from, reply: (t) => conn.sendMessage(from, { text: t }, { quoted: mek }) }, false);
}

module.exports = {
  attach, attachConn, getViewOnce, voGet, cacheViewOnce, cacheIncoming,
  findMedia, unwrap, unwrapMessage: (m) => unwrap(m).msg, unwrapVO: unwrap, findCtx,
  obtainMedia, runVV, extractQuoted, sendRetrieved,
  antivvGet, antivvSet, connNumber, ownerJid, diagStr,
  voCount: () => global.__queenVoCache.size,
};
