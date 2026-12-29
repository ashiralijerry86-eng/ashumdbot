// Shared view-once / quoted-media helpers for Queen-MD.
// Handles every wrapper WhatsApp uses: ephemeral, viewOnce,
// viewOnceMessageV2, viewOnceMessageV2Extension, documentWithCaption.
const { downloadContentFromMessage, getContentType } = require('@whiskeysockets/baileys');

const WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
];


// Store JSON mein Buffer {type:'Buffer',data:[...]} ban jata hai — wapas Buffer karo.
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

// Quoted view-once mein aksar url/directPath hota hi nahi (WhatsApp quote mein
// media keys kaat deta hai) — asal message store se stanzaId par nikalo,
// phir bhi na mile to conn.updateMediaMessage se reupload mangwao.
async function downloadQuotedMedia(conn, info) {
  const kind = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', stickerMessage: 'sticker', documentMessage: 'document' }[info.type];
  if (!kind) throw new Error('Unsupported media type: ' + info.type);
  let lastErr = null;
  const tryNode = async (node, label) => {
    if (!node || (!node.url && !node.directPath)) throw new Error(label + ': url/directPath nahi');
    const buf = await streamToBuffer(reviveBuffers(node), kind);
    if (!buf.length) throw new Error(label + ': khali download');
    return buf;
  };
  try { return await tryNode(info.node, 'quoted'); } catch (e) { lastErr = e; }
  // 1) Store se asal message
  let storedNode = null;
  if (info.stanzaId) {
    try {
      const { loadMessage } = require('./store');
      const stored = await loadMessage(info.stanzaId);
      const rawMsg = stored && (stored.message?.message || stored.message);
      if (rawMsg) {
        const inner = unwrapMessage(reviveBuffers(rawMsg));
        const t = inner && getContentType(inner);
        if (t && inner[t]) storedNode = inner[t];
      }
    } catch (e) { lastErr = e; }
  }
  if (storedNode) {
    try { return await tryNode(storedNode, 'store'); } catch (e) { lastErr = e; }
  }
  // 2) Reupload request
  if (conn && typeof conn.updateMediaMessage === 'function' && info.stanzaId) {
    try {
      const waMsg = {
        key: { remoteJid: info.chat, id: info.stanzaId, participant: info.participant || undefined, fromMe: !!info.fromMe },
        message: { [info.type]: reviveBuffers(storedNode || info.node) },
      };
      const updated = await conn.updateMediaMessage(waMsg);
      const inner = unwrapMessage(updated?.message || {});
      const t = inner && getContentType(inner);
      if (t && inner[t]) return await tryNode(inner[t], 'reupload');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Media download nahi ho saka');
}

function unwrapMessage(msg) {
  let cur = msg;
  for (let i = 0; i < 6 && cur; i++) {
    const type = getContentType(cur);
    if (WRAPPERS.includes(type) && cur[type]?.message) {
      cur = cur[type].message;
    } else break;
  }
  return cur;
}

// Returns { type, node, caption, mimetype, ptt, download() } or null.
// Works with both shapes: sms() quoted node, and raw contextInfo.quotedMessage.
function extractQuoted(mek, m) {
  const candidates = [];
  if (m?.quoted) candidates.push(m.quoted);
  if (mek?.quoted && mek.quoted !== m?.quoted) candidates.push(mek.quoted);
  const ctx =
    mek?.message?.extendedTextMessage?.contextInfo ||
    m?.msg?.contextInfo ||
    mek?.msg?.contextInfo;
  if (ctx?.quotedMessage) candidates.push(ctx.quotedMessage);

  for (const cand of candidates) {
    if (!cand) continue;
    // Raw message object: { viewOnceMessageV2: { message: { imageMessage: {...} } } }
    let inner = unwrapMessage(cand.message && typeof cand.message === 'object' && !cand.mtype ? cand.message : cand);
    let type = inner ? getContentType(inner) : null;
    let node = type ? inner[type] : null;
    // sms() shape: quoted IS the media node, mtype tells the type.
    if ((!node || typeof node !== 'object') && cand.mtype) {
      type = cand.mtype;
      node = cand;
      // sms() before fix: vv node was { message: { imageMessage: {...} } }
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
      stanzaId: ctx?.stanzaId || cand.id || '',
      chat: ctx?.remoteJid || cand.chat || mek?.key?.remoteJid || '',
      participant: ctx?.participant || cand.sender || '',
      fromMe: cand.fromMe || false,
    };
    info.download = async (conn) => downloadQuotedMedia(conn, info);
    return info;
  }
  return null;
}

async function sendRetrieved(conn, mek, from, quoted, footer) {
  if (!['imageMessage', 'videoMessage', 'audioMessage'].includes(quoted.type)) return false;
  const buffer = await quoted.download(conn);
  if (!buffer?.length) throw new Error('Media download khali aya (expired ho sakta hai).');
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

module.exports = { unwrapMessage, extractQuoted, sendRetrieved, WRAPPERS, downloadQuotedMedia, reviveBuffers };
