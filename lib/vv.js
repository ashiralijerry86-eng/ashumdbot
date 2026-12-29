// Shared view-once / quoted-media helpers for Queen-MD.
// Handles every wrapper WhatsApp uses: ephemeral, viewOnce,
// viewOnceMessageV2, viewOnceMessageV2Extension, documentWithCaption.
//
// v7: Ashu-MD wala tareeqa — view-once media message AATE HI download karke
// cache (memory + disk) mein rakh lo. Phir .vv reply sirf cache se bhejta
// hai; quoted/store/reupload sirf backup hain. Wajah: WhatsApp quote mein
// media url/directPath kaat deta hai aur store har thodi der mein saaf ho
// jata tha, is liye purana tareeqa bar bar fail hota tha.
const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage, downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys');

const WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'deviceSentMessage',
];
const VO_WRAPPERS = ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension'];
const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage'];
const KIND = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', stickerMessage: 'sticker', documentMessage: 'document' };

function unwrapMessage(msg) {
  let cur = msg;
  for (let i = 0; i < 6 && cur; i++) {
    const type = getContentType(cur);
    if (WRAPPERS.includes(type) && cur[type]?.message) cur = cur[type].message;
    else break;
  }
  return cur;
}

function unwrapVO(msg) {
  let cur = msg, viewOnce = false;
  for (let i = 0; i < 6 && cur; i++) {
    const type = getContentType(cur);
    if (WRAPPERS.includes(type) && cur[type]?.message) {
      if (VO_WRAPPERS.includes(type)) viewOnce = true;
      cur = cur[type].message;
    } else break;
  }
  return { msg: cur || {}, viewOnce };
}

function reviveBuffers(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  // v9 ASAL BUG: mediaKey Buffer/Uint8Array hota hai; purana code usay
  // plain object {0:..,1:..} bana deta tha, download har dafa fail.
  if (Buffer.isBuffer(obj) || obj instanceof Uint8Array) return obj;
  if (obj.type === 'Buffer' && Array.isArray(obj.data)) return Buffer.from(obj.data);
  if (Array.isArray(obj)) return obj.map(reviveBuffers);
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = reviveBuffers(v);
  return out;
}

async function streamToBuffer(node, kind) {
  const stream = await downloadContentFromMessage(node, kind);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// ───────── view-once cache (memory + disk) ─────────
const VO_MAX_ITEMS = 30, VO_MAX_BYTES = 80 * 1024 * 1024, VO_TTL = 24 * 60 * 60 * 1000;
if (!global.__queenVoCache) global.__queenVoCache = new Map();
const VO_DIR = path.join(process.cwd(), 'store', 'vo-cache');
const safeId = (id) => String(id || '').replace(/[^A-Za-z0-9_-]/g, '');

function voPut(id, item) {
  if (!id) return;
  const c = global.__queenVoCache;
  c.set(id, { ...item, at: Date.now() });
  let total = 0; for (const v of c.values()) total += v.buffer.length;
  while (c.size > VO_MAX_ITEMS || total > VO_MAX_BYTES) {
    const first = c.keys().next().value;
    total -= c.get(first).buffer.length;
    c.delete(first);
  }
  try {
    fs.mkdirSync(VO_DIR, { recursive: true });
    const safe = safeId(id);
    if (!safe) return;
    fs.writeFileSync(path.join(VO_DIR, safe + '.bin'), item.buffer);
    fs.writeFileSync(path.join(VO_DIR, safe + '.json'),
      JSON.stringify({ kind: item.kind, type: item.type, mimetype: item.mimetype, caption: item.caption, ptt: !!item.ptt }));
    const files = fs.readdirSync(VO_DIR).filter(f => f.endsWith('.json'))
      .map(f => ({ f, t: fs.statSync(path.join(VO_DIR, f)).mtimeMs })).sort((a, b) => a.t - b.t);
    while (files.length > 60 || (files.length && Date.now() - files[0].t > VO_TTL)) {
      const x = files.shift().f.replace('.json', '');
      for (const e of ['.json', '.bin']) { try { fs.rmSync(path.join(VO_DIR, x + e)); } catch (_) {} }
    }
  } catch (_) {}
}

function voGet(id) {
  if (!id) return null;
  const hit = global.__queenVoCache.get(id);
  if (hit && hit.buffer?.length) return hit;
  try {
    const safe = safeId(id);
    if (!safe) return null;
    const meta = JSON.parse(fs.readFileSync(path.join(VO_DIR, safe + '.json'), 'utf8'));
    const buffer = fs.readFileSync(path.join(VO_DIR, safe + '.bin'));
    if (!buffer.length) return null;
    const item = { ...meta, buffer };
    global.__queenVoCache.set(id, { ...item, at: Date.now() });
    return item;
  } catch (_) { return null; }
}

// ───────── .antivv setting (per paired number, file mein save) ─────────
const ANTIVV_FILE = path.join(process.cwd(), 'store', 'antivv.json');
function antivvLoad() { try { return JSON.parse(fs.readFileSync(ANTIVV_FILE, 'utf8')); } catch (_) { return {}; } }
function antivvGet(num) { return !!antivvLoad()[String(num || '').replace(/[^0-9]/g, '')]; }
function antivvSet(num, on) {
  const all = antivvLoad();
  const k = String(num || '').replace(/[^0-9]/g, '');
  if (on) all[k] = true; else delete all[k];
  try { fs.mkdirSync(path.dirname(ANTIVV_FILE), { recursive: true }); fs.writeFileSync(ANTIVV_FILE, JSON.stringify(all)); } catch (_) {}
  return !!all[k];
}
if (!global.__queenVvDiag) global.__queenVvDiag = { seen:0, vvSeen:0, dlOk:0, dlFail:0, attached:0, lastErr:'' };
const diag = () => global.__queenVvDiag;
const diagStr = () => { const d=diag(); return `seen:${d.seen} vv:${d.vvSeen} ok:${d.dlOk} fail:${d.dlFail} att:${d.attached}` + (d.lastErr?` err:${d.lastErr}`:''); };
const connNumber = (conn) => String(conn?.user?.id || '').split(':')[0].split('@')[0].replace(/[^0-9]/g, '');

// Media node kahin bhi chhupa ho (wrapper ke andar) dhoond lo.
function deepFindMedia(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return null;
  for (const t of MEDIA_TYPES) if (obj[t] && typeof obj[t] === 'object') return { type: t, node: obj[t] };
  for (const v of Object.values(obj)) { const r = deepFindMedia(v, depth + 1); if (r) return r; }
  return null;
}
const hasVOWrapper = (obj, depth = 0) => {
  if (!obj || typeof obj !== 'object' || depth > 6) return false;
  return Object.entries(obj).some(([k, v]) => VO_WRAPPERS.includes(k) || hasVOWrapper(v, depth + 1));
};

// Message aate hi: view-once hai to media download karke cache kar lo.
// conn mile aur .antivv on ho to khuli hui media usi chat mein bhej do.
async function cacheIncoming(mek, conn) {
  try {
    diag().seen++;
    if (!mek?.message || !mek.key?.id) return null;
    const already = voGet(mek.key.id);
    const found = deepFindMedia(mek.message);
    if (!found) return null;
    const { type, node } = found;
    if (!(hasVOWrapper(mek.message) || node.viewOnce === true)) return null;
    diag().vvSeen++;
    let item = already;
    if (!item) {
      const media = reviveBuffers(node);
      let buffer = null;
      // Pehle asal full message se downloadMediaMessage (reupload ke saath),
      // phir seedha node stream backup.
      try { buffer = await streamToBuffer(media, KIND[type]); }
      catch (e) { diag().lastErr = 'stream:' + String(e.message||e).slice(0,50); }
      if (!buffer?.length) {
        try {
          const innerMsg = unwrapMessage(mek.message);
          buffer = await downloadMediaMessage(
            { key: mek.key, message: innerMsg },
            conn?.updateMediaMessage ? conn.updateMediaMessage.bind(conn) : undefined
          );
        } catch (e) { diag().lastErr = 'dlmm:' + String(e.message||e).slice(0,50); }
      }
      if (!buffer?.length) { diag().dlFail++; return null; }
      diag().dlOk++;
      item = { buffer, kind: KIND[type], type, mimetype: node.mimetype || '', caption: node.caption || '', ptt: !!node.ptt };
      voPut(mek.key.id, item);
      console.log('[VV-CACHE] saved', type, mek.key.id);
    }
    if (conn && antivvGet(connNumber(conn)) && mek.key.remoteJid && !global.__queenAntivvSent?.has(mek.key.id)) {
      if (!global.__queenAntivvSent) global.__queenAntivvSent = new Set();
      global.__queenAntivvSent.add(mek.key.id);
      const caption = (item.caption ? item.caption + '\n\n' : '') + '> *ᴀɴᴛɪ-ᴠᴠ • ᴘᴏᴡᴇʀᴇᴅ ʙʏ 𝙌𝙐𝙀𝙀𝙉🦋-MD ⚡*';
      const content = item.type === 'videoMessage'
        ? { video: item.buffer, caption, mimetype: item.mimetype || 'video/mp4' }
        : item.type === 'audioMessage'
          ? { audio: item.buffer, mimetype: item.mimetype || 'audio/mp4', ptt: !!item.ptt }
          : { image: item.buffer, caption, mimetype: item.mimetype || 'image/jpeg' };
      await conn.sendMessage(mek.key.remoteJid, content);
      console.log('[ANTIVV] resent', mek.key.id);
    }
    return item;
  } catch (e) {
    console.warn('[VV-CACHE] fail:', e.message);
    return null;
  }
}

// Har socket par ek dafa upsert listener lagao (plugin load par conn nahi
// milta, is liye pehle message/command par attach hota hai).
const attached = new WeakSet();
function attachConn(conn) {
  try {
    if (!conn?.ev || attached.has(conn)) return;
    attached.add(conn); diag().attached++;
    conn.ev.on('messages.upsert', ({ messages }) => {
      for (const mek of messages || []) {
        cacheIncoming({ key: mek.key, message: mek.message }, conn).catch(() => {});
      }
    });
    console.log('[VV-CACHE] listener attached');
  } catch (e) { console.warn('[VV-CACHE] attach fail:', e.message); }
}

// ───────── quoted nikalna ─────────
function findCtx(message) {
  const { msg } = unwrapVO(message);
  for (const k of Object.keys(msg || {})) {
    const v = msg[k];
    if (v && typeof v === 'object' && v.contextInfo && (v.contextInfo.stanzaId || v.contextInfo.quotedMessage)) return v.contextInfo;
  }
  return {};
}

function extractQuoted(mek, m) {
  const ctx = findCtx(mek?.message);
  const candidates = [];
  if (ctx.quotedMessage) candidates.push(ctx.quotedMessage);
  if (m?.quoted) candidates.push(m.quoted);
  if (mek?.quoted && mek.quoted !== m?.quoted) candidates.push(mek.quoted);

  for (const cand of candidates) {
    if (!cand) continue;
    let inner = unwrapMessage(cand.message && typeof cand.message === 'object' && !cand.mtype ? cand.message : cand);
    let type = inner ? getContentType(inner) : null;
    let node = type ? inner[type] : null;
    if ((!node || typeof node !== 'object') && cand.mtype) {
      type = cand.mtype;
      node = cand;
      if (WRAPPERS.includes(type) && cand.message) {
        inner = unwrapMessage({ [type]: cand });
        type = getContentType(inner);
        node = inner[type];
      }
    }
    if (!type || node == null) continue;
    if (typeof node === 'string') node = { text: node };
    if (typeof node !== 'object') continue;
    const info = {
      type,
      node,
      caption: node.caption || node.text || cand.caption || cand.text || '',
      mimetype: node.mimetype || cand.mimetype || '',
      ptt: node.ptt || cand.ptt || false,
      stanzaId: ctx.stanzaId || cand.id || '',
      chat: ctx.remoteJid || cand.chat || mek?.key?.remoteJid || '',
      participant: ctx.participant || cand.sender || '',
      fromMe: cand.fromMe || false,
    };
    info.download = async (conn) => downloadQuotedMedia(conn, info);
    return info;
  }
  if (ctx.stanzaId) {
    const info = {
      type: '', node: null, caption: '', mimetype: '', ptt: false,
      stanzaId: ctx.stanzaId, chat: ctx.remoteJid || mek?.key?.remoteJid || '',
      participant: ctx.participant || '', fromMe: false,
    };
    info.download = async (conn) => downloadQuotedMedia(conn, info);
    return info;
  }
  return null;
}

// ───────── download chain, har step ka short reason code ─────────
async function downloadQuotedMedia(conn, info) {
  const reasons = [];
  const cached = voGet(info.stanzaId);
  if (cached?.buffer?.length) {
    info.type = cached.type || info.type;
    info.caption = info.caption || cached.caption || '';
    info.mimetype = info.mimetype || cached.mimetype || '';
    info.ptt = info.ptt || cached.ptt || false;
    return cached.buffer;
  }
  reasons.push('cache:miss(' + global.__queenVoCache.size + ') ' + diagStr());

  const tryNode = async (node, label) => {
    if (!node || (!node.url && !node.directPath)) { reasons.push(label + ':no-url'); return null; }
    try {
      const buf = await streamToBuffer(reviveBuffers(node), KIND[info.type]);
      if (buf.length) return buf;
      reasons.push(label + ':empty');
    } catch (e) { reasons.push(label + ':' + String(e.message || e).slice(0, 60)); }
    return null;
  };

  if (KIND[info.type] && info.node) {
    const buf = await tryNode(info.node, 'quoted');
    if (buf) return buf;
  } else reasons.push('quoted:no-media');

  let stored = null, storedNode = null;
  if (info.stanzaId) {
    try {
      const { loadMessage } = require('./store');
      stored = await loadMessage(info.stanzaId);
      const rawMsg = stored && (stored.message?.message || stored.message);
      if (rawMsg) {
        const inner = unwrapMessage(reviveBuffers(rawMsg));
        const t = inner && getContentType(inner);
        if (t && inner[t]) {
          storedNode = inner[t];
          if (!info.type) info.type = t;
        }
      }
      if (!storedNode) reasons.push('store:miss');
    } catch (e) { reasons.push('store:' + String(e.message || e).slice(0, 40)); }
  }
  if (storedNode && KIND[info.type]) {
    const buf = await tryNode(storedNode, 'store');
    if (buf) return buf;
  }

  if (conn?.updateMediaMessage && info.stanzaId && info.type && KIND[info.type]) {
    // Quoted node mein url/directPath nahi hota, is liye downloadMediaMessage
    // pehle hi "not a media message" phenk deta tha. Sahi tareeqa: pehle
    // updateMediaMessage(fullMessage) se reupload mangwao (mediaKey quoted
    // node mein hota hai), phir node se seedha download karo.
    const keys = [
      stored?.message?.key,
      { remoteJid: info.chat, id: info.stanzaId, participant: info.participant || undefined, fromMe: !!info.fromMe },
      { remoteJid: info.chat, id: info.stanzaId, fromMe: true },
      { remoteJid: info.chat, id: info.stanzaId, fromMe: false },
    ].filter(Boolean);
    for (const key of keys) {
      try {
        const node = reviveBuffers(storedNode || info.node || {});
        if (!node.mediaKey) { reasons.push('reupload:no-mediaKey'); break; }
        const full = { key, message: { [info.type]: node } };
        let buf = null;
        try { buf = await downloadMediaMessage(full, conn.updateMediaMessage.bind(conn)); } catch (_) {}
        if (!buf?.length) {
          await conn.updateMediaMessage(full);
          buf = await streamToBuffer(node, KIND[info.type]);
        }
        if (buf?.length) { voPut(info.stanzaId, { buffer: buf, kind: KIND[info.type], type: info.type, mimetype: info.mimetype, caption: info.caption, ptt: info.ptt }); return buf; }
        reasons.push('reupload:empty');
      } catch (e) { reasons.push('reupload:' + String(e.message || e).slice(0, 60)); }
    }
  } else reasons.push('reupload:skip');

  const err = new Error('[' + reasons.join(' | ') + ']');
  err.reasons = reasons;
  throw err;
}

async function sendRetrieved(conn, mek, from, quoted, footer) {
  attachConn(conn);
  const buffer = await quoted.download(conn);
  if (!buffer?.length) throw new Error('[download:empty]');
  if (!MEDIA_TYPES.includes(quoted.type)) return false;
  const text = (quoted.caption || '').trim();
  const caption = text ? `${text}\n\n${footer}` : footer;
  let content;
  if (quoted.type === 'imageMessage') content = { image: buffer, caption, mimetype: quoted.mimetype || 'image/jpeg' };
  else if (quoted.type === 'videoMessage') content = { video: buffer, caption, mimetype: quoted.mimetype || 'video/mp4' };
  else content = { audio: buffer, mimetype: quoted.mimetype || 'audio/mp4', ptt: quoted.ptt || false };
  try {
    const { contextInfo } = require('./channel');
    if (contextInfo) content.contextInfo = contextInfo;
  } catch {}
  await conn.sendMessage(from, content, { quoted: mek });
  return true;
}

const voCount = () => global.__queenVoCache.size;
module.exports = { diagStr, voCount, unwrapMessage, unwrapVO, extractQuoted, sendRetrieved, WRAPPERS, downloadQuotedMedia, reviveBuffers, cacheIncoming, attachConn, voGet, voPut, antivvGet, antivvSet, connNumber };
