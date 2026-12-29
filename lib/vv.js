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
    const mediaKind = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', stickerMessage: 'sticker', documentMessage: 'document' }[type];
    return {
      type,
      node,
      caption: node.caption || node.text || cand.caption || cand.text || '',
      mimetype: node.mimetype || cand.mimetype || '',
      ptt: node.ptt || cand.ptt || false,
      download: async () => {
        if (!mediaKind) throw new Error('Unsupported media type: ' + type);
        // Prefer sms() download when node came from there and has keys.
        const stream = await downloadContentFromMessage(node, mediaKind);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        return Buffer.concat(chunks);
      },
    };
  }
  return null;
}

async function sendRetrieved(conn, mek, from, quoted, footer) {
  if (!['imageMessage', 'videoMessage', 'audioMessage'].includes(quoted.type)) return false;
  const buffer = await quoted.download();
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

module.exports = { unwrapMessage, extractQuoted, sendRetrieved, WRAPPERS };
