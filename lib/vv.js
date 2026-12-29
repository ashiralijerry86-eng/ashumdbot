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

// Message aate hi: view-once hai to media download karke cache kar lo.
async function cacheIncoming(mek) {
  try {
    if (!mek?.message || !mek.key?.id) return null;
    if (voGet(mek.key.id)) return null;
    const { msg, viewOnce } = unwrapVO(mek.message);
    const type = MEDIA_TYPES.find(t => msg[t]);
    if (!type) return null;
    const media = msg[type];
    if (!(viewOnce || media.viewOnce === true)) return null;
    const buffer = await streamToBuffer(reviveBuffers(media), KIND[type]);
    if (!buffer.length) return null;
    const item = { buffer, kind: KIND[type], type, mimetype: media.mimetype || '', caption: media.caption || '', ptt: !!media.ptt };
    voPut(mek.key.id, item);
    console.log('[VV-CACHE] saved', type, mek.key.id);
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
    attached.add(conn);
    conn.ev.on('messages.upsert', ({ messages }) => {
      for (const mek of messages || []) {
        cacheIncoming({ key: mek.key, message: mek.message }).catch(() => {});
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
  reasons.push('cache:miss');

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

  if (conn && info.stanzaId && info.type) {
    const node = reviveBuffers(storedNode || info.node || {});
    const keys = [
      stored?.message?.key,
      { remoteJid: info.chat, id: info.stanzaId, participant: info.participant || undefined, fromMe: !!info.fromMe },
      { remoteJid: info.chat, id: info.stanzaId, fromMe: false },
    ].filter(Boolean);
    for (const key of keys) {
      try {
        const buf = await downloadMediaMessage(
          { key, message: { [info.type]: node } }, 'buffer', {},
          { reuploadRequest: conn.updateMediaMessage, logger: console });
        if (buf?.length) return buf;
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

module.exports = { unwrapMessage, unwrapVO, extractQuoted, sendRetrieved, WRAPPERS, downloadQuotedMedia, reviveBuffers, cacheIncoming, attachConn, voGet, voPut };
