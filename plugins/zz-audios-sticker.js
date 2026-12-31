// plugins/zz-audios-sticker.js — .audios (video par reply) -> awaaz wala sticker
// Ashu-MD ke .audios se copy kiya gaya tareeqa, Queen-MD ke liye.
// Aliases: .audios .audio .audiosticker .vsticker
// WhatsApp ka NATIVE sound sticker: ek hi sticker, speaker icon ke saath,
// tap karne par video ki awaaz bajti hai (60 second tak).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { cmd } = require('../command');

const ffmpegBin = () => { try { return require('@ffmpeg-installer/ffmpeg').path || 'ffmpeg'; } catch (_) { return 'ffmpeg'; } };
function run(args, timeout = 120000) {
    return new Promise((resolve, reject) => {
        const p = spawn(ffmpegBin(), ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} reject(new Error('Sticker banne mein bohat der lagi (timeout)')); }, timeout);
        p.stderr.on('data', d => { err += d; if (err.length > 6000) err = err.slice(-3000); });
        p.on('error', e => { clearTimeout(t); reject(e); });
        p.on('close', c => { clearTimeout(t); c === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || 'ffmpeg error')); });
    });
}

// Reply (quoted) ya caption wali video -> { node, download } warna null.
// Queen mein quoted kabhi m.quoted mein nahi banta, kabhi ephemeral /
// documentWithCaption lapait mein aata hai — dono raste check karo
// (anti-vv wala proven tareeqa), warna asal video par bhi mana kar deta hai.
function unwrapMsg(msg) {
    let cur = msg;
    for (let i = 0; i < 5 && cur; i++) {
        const inner = cur.ephemeralMessage?.message ||
            cur.viewOnceMessage?.message ||
            cur.viewOnceMessageV2?.message ||
            cur.viewOnceMessageV2Extension?.message ||
            cur.documentWithCaptionMessage?.message;
        if (!inner) break;
        cur = inner;
    }
    return cur;
}
function videoFromRaw(conn, raw) {
    const inner = unwrapMsg(raw);
    if (!inner) return null;
    const node = inner.videoMessage ||
        (inner.documentMessage && /^video\//i.test(inner.documentMessage.mimetype || '') ? inner.documentMessage : null);
    if (!node) return null;
    const mtype = inner.videoMessage ? 'videoMessage' : 'documentMessage';
    return {
        node,
        download: () => conn.downloadMediaMessage({ message: inner, mtype })
    };
}
function findVideo(conn, mek, m) {
    const q = m && m.quoted;
    if (q) {
        // m.quoted ke andar asal message ho to wahi sab se pakka hai.
        const fromRaw = q.message ? videoFromRaw(conn, q.message) : null;
        if (fromRaw) return fromRaw;
        const mime = q.mimetype || (q.msg && q.msg.mimetype) || '';
        if ((q.mtype === 'videoMessage' || (q.mtype === 'documentMessage' && /^video\//i.test(mime))) && typeof q.download === 'function') {
            return { node: q.msg || q, download: () => q.download() };
        }
    }
    // m.quoted na bana ho to mek ke contextInfo se quotedMessage nikalo.
    const msg = unwrapMsg(mek && mek.message) || {};
    const ctx = msg.extendedTextMessage?.contextInfo ||
        msg.imageMessage?.contextInfo ||
        msg.videoMessage?.contextInfo ||
        msg.documentMessage?.contextInfo || {};
    if (ctx.quotedMessage) {
        const fromCtx = videoFromRaw(conn, ctx.quotedMessage);
        if (fromCtx) return fromCtx;
    }
    // Caption mein .audios likha ho to yehi message video hai.
    if (m && m.mtype === 'videoMessage' && typeof m.download === 'function') {
        return { node: m.msg || {}, download: () => m.download() };
    }
    if (msg.videoMessage) return videoFromRaw(conn, msg);
    return null;
}

// Sticker pack metadata (EXIF): pack name "POWERED BY ASHU" nazar aata hai.
const STICKER_PACK_NAME = 'POWERED BY ASHU';
const STICKER_PACK_AUTHOR = 'ASHU';
function addStickerExif(webp) {
    try {
        if (!Buffer.isBuffer(webp) || webp.length < 21) return webp;
        if (webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') return webp;
        if (webp.includes(Buffer.from('EXIF'))) return webp;
        const json = Buffer.from(JSON.stringify({
            'sticker-pack-id': 'queen-md-audios',
            'sticker-pack-name': STICKER_PACK_NAME,
            'sticker-pack-publisher': STICKER_PACK_AUTHOR,
            emojis: ['🧩']
        }), 'utf8');
        const exif = Buffer.alloc(26 + json.length);
        exif.write('II', 0, 'ascii');
        exif.writeUInt16LE(42, 2);
        exif.writeUInt32LE(8, 4);
        exif.writeUInt16LE(1, 8);
        exif.writeUInt16LE(0x5741, 10);
        exif.writeUInt16LE(7, 12);
        exif.writeUInt32LE(json.length, 14);
        exif.writeUInt32LE(26, 18);
        exif.writeUInt32LE(0, 22);
        json.copy(exif, 26);
        const chunk = Buffer.alloc(8 + exif.length + (exif.length % 2));
        chunk.write('EXIF', 0, 'ascii');
        chunk.writeUInt32LE(exif.length, 4);
        exif.copy(chunk, 8);
        const out = Buffer.concat([webp, chunk]);
        out.writeUInt32LE(out.length - 8, 4);
        if (out.toString('ascii', 12, 16) === 'VP8X') out[20] |= 0x08;
        return out;
    } catch (_) { return webp; }
}

const MAX_BYTES = 60 * 1024 * 1024;
const STICKER_MAX = 500 * 1024;
const SOUND_MAX_SECONDS = 60;
function attemptsFor(seconds) {
    const t = Math.max(1, Math.min(seconds || SOUND_MAX_SECONDS, SOUND_MAX_SECONDS));
    if (t <= 12) return [
        { t, fps: 10, q: 42 }, { t, fps: 8, q: 30 },
        { t, fps: 6, q: 20 }, { t, fps: 5, q: 12 }
    ];
    if (t <= 30) return [
        { t, fps: 6, q: 32 }, { t, fps: 5, q: 22 },
        { t, fps: 4, q: 15 }, { t, fps: 3, q: 10 }
    ];
    return [
        { t, fps: 4, q: 24 }, { t, fps: 3, q: 16 },
        { t, fps: 3, q: 10 }, { t, fps: 2, q: 7 }
    ];
}

async function videoToSticker(input, dir, seconds) {
    let best = null;
    const attempts = attemptsFor(seconds);
    for (let i = 0; i < attempts.length; i++) {
        const a = attempts[i];
        const out = path.join(dir, `out${i}.webp`);
        await run(['-i', input, '-t', String(a.t), '-an',
            '-vf', `fps=${a.fps},scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba`,
            '-loop', '0', '-c:v', 'libwebp', '-quality', String(a.q), '-compression_level', '4', out], 240000);
        const buf = fs.readFileSync(out);
        if (!best || buf.length < best.buf.length) best = { buf, seconds: a.t };
        if (buf.length <= STICKER_MAX) return { buf: addStickerExif(buf), seconds: a.t };
    }
    return { buf: addStickerExif(best.buf), seconds: best.seconds };
}

async function extractAudio(input, dir, seconds) {
    const out = path.join(dir, 'sound.ogg');
    try {
        await run(['-i', input, '-t', String(seconds), '-vn', '-map', '0:a:0',
            '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', out], 120000);
    } catch (_) { return null; }
    try {
        const buf = fs.readFileSync(out);
        return buf.length > 1024 ? buf : null;
    } catch (_) { return null; }
}

// Sound sticker seedha bhejo: Baileys ka {sticker, sound} rasta 30 second se
// lambi awaaz rok deta hai, is liye stickerMessage ke andar audioMessage khud
// laga kar audioStickerMessage mein wrap karte hain (speaker icon wala sticker).
async function sendSoundSticker(conn, jid, sticker, sound, seconds, quoted) {
    const { prepareWAMessageMedia, generateWAMessageFromContent } = require('@whiskeysockets/baileys');
    const opts = { upload: conn.waUploadToServer };
    const [prepared, audioPrepared] = await Promise.all([
        prepareWAMessageMedia({ sticker, isAnimated: true }, opts),
        prepareWAMessageMedia({ audio: sound, mimetype: 'audio/ogg; codecs=opus', seconds: Math.ceil(seconds) }, opts)
    ]);
    prepared.stickerMessage.audioMessage = audioPrepared.audioMessage;
    const content = { audioStickerMessage: { message: prepared } };
    const msg = generateWAMessageFromContent(jid, content, { userJid: conn.user && conn.user.id, quoted });
    await conn.relayMessage(jid, msg.message, { messageId: msg.key.id });
}

cmd({
    pattern: 'audios',
    alias: ['audio', 'audiosticker', 'vsticker'],
    desc: 'Video ko reply karke awaaz wala (sound) sticker banao',
    category: 'photoedit',
    react: '🧩',
    use: '.audios (video par reply)',
    filename: __filename
}, async (conn, mek, m, { from, reply }) => {
    const video = findVideo(conn, mek, m);
    if (!video) {
        return reply('🧩 Pehle *asal video* bhejo, phir us video par reply karke `.audios` likho, awaaz wala sticker ban jayega.\n\nLink ya text wale message par sticker nahi banta.');
    }
    const dir = path.join(os.tmpdir(), 'queen-audios-' + crypto.randomBytes(5).toString('hex'));
    fs.mkdirSync(dir, { recursive: true });
    try {
        conn.sendMessage(from, { react: { text: '⏳', key: mek.key } }).catch(() => {});
        const buf = await video.download();
        if (!buf || !buf.length) throw new Error('Video download nahi hui');
        if (buf.length > MAX_BYTES) throw new Error('Video bohat bari hai (60MB se kam bhejo)');
        const input = path.join(dir, 'in.mp4');
        fs.writeFileSync(input, buf);
        const videoSeconds = Number(video.node && video.node.seconds) || SOUND_MAX_SECONDS;
        const { buf: sticker } = await videoToSticker(input, dir, videoSeconds);
        const sound = await extractAudio(input, dir, Math.min(videoSeconds, SOUND_MAX_SECONDS));
        if (sound) {
            try {
                await sendSoundSticker(conn, from, sticker, sound, Math.min(videoSeconds, SOUND_MAX_SECONDS), mek);
            } catch (e) {
                console.error('[AUDIOS-NATIVE-FALLBACK]', e.message);
                await conn.sendMessage(from, { sticker, isAnimated: true }, { quoted: mek });
                await conn.sendMessage(from, { audio: sound, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: mek })
                    .catch(e2 => console.error('[AUDIOS-SOUND-SEND]', e2.message));
            }
        } else {
            await conn.sendMessage(from, { sticker, isAnimated: true }, { quoted: mek });
            reply('🔇 Is video mein awaaz nahi thi, is liye sirf sticker bheja hai.').catch(() => {});
        }
        conn.sendMessage(from, { react: { text: '✅', key: mek.key } }).catch(() => {});
    } catch (e) {
        console.error('[AUDIOS-STICKER]', e.message);
        conn.sendMessage(from, { react: { text: '❌', key: mek.key } }).catch(() => {});
        reply('❌ Video sticker nahi ban saka: ' + e.message);
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
});

module.exports = { addStickerExif, STICKER_PACK_NAME, findVideo, attemptsFor, videoToSticker, extractAudio };
