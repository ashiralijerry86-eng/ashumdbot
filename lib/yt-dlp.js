// lib/yt-dlp.js — Queen-MD download engine (2026-12-29 v3)
// Railway IP par YouTube "Sign in to confirm you're not a bot" deta hai.
// Fix: (1) yt-dlp ke alag alag player clients bari bari try karo,
// (2) audio phir bhi na mile to JioSaavn se wahi song, (3) phir SoundCloud.
// Video ke liye client rotation hi hai (cobalt/piped/invidious test kiye, band thay).
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BIN_DIR = path.join(os.tmpdir(), 'queen-ytdlp');
const BIN = path.join(BIN_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
let binPromise = null;

async function ensureBinary() {
    if (binPromise) return binPromise;
    binPromise = (async () => {
        try {
            if (fs.existsSync(BIN) && fs.statSync(BIN).size > 1000000) return BIN;
        } catch {}
        const asset = process.platform === 'win32' ? 'yt-dlp.exe'
            : process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
        const urls = [
            `https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/${asset}`,
            `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`
        ];
        for (const u of urls) {
            try {
                const res = await fetch(u, { redirect: 'follow' });
                if (!res.ok) continue;
                const buf = Buffer.from(await res.arrayBuffer());
                if (buf.length < 1000000) continue;
                fs.mkdirSync(BIN_DIR, { recursive: true });
                fs.writeFileSync(BIN, buf, { mode: 0o755 });
                console.log('[QUEEN-YTDLP] nightly yt-dlp ready');
                return BIN;
            } catch (e) {
                console.warn('[QUEEN-YTDLP] download fail:', e.message);
            }
        }
        return 'yt-dlp';
    })();
    return binPromise;
}

function cookiesArgs() {
    const v = String(process.env.YTDLP_COOKIES || '').trim();
    if (!v) return [];
    try {
        if (fs.existsSync(v)) return ['--cookies', v];
        const f = path.join(os.tmpdir(), 'queen-yt-cookies.txt');
        const text = v.includes('youtube.com') ? v : Buffer.from(v, 'base64').toString('utf8');
        if (text.includes('youtube.com')) { fs.writeFileSync(f, text); return ['--cookies', f]; }
    } catch {}
    return [];
}

async function runYtDlp(args, timeoutMs, client) {
    const bin = await ensureBinary();
    const full = ['--js-runtimes', 'node', '--no-warnings', '--no-playlist',
        ...(client ? ['--extractor-args', `youtube:player_client=${client}`] : []),
        ...(process.env.YTDLP_NO_CHECK_CERT ? ['--no-check-certificates'] : []),
        '--socket-timeout', '30', '--retries', '2', '--fragment-retries', '2',
        ...cookiesArgs(), ...args];
    return new Promise((resolve, reject) => {
        execFile(bin, full, { timeout: timeoutMs || 240000, maxBuffer: 1024 * 1024 * 16 }, (err, stdout, stderr) => {
            if (err) {
                const tail = String(stderr || err.message || 'yt-dlp failed').trim().split('\n').slice(-3).join(' ');
                return reject(new Error(tail.slice(-400)));
            }
            resolve(String(stdout || ''));
        });
    });
}

// Ashu-MD par proven order: tv_downgraded/tv_simply PO-token-free hain,
// Queen ki purani list mein ye thay hi nahi — is liye .video har dafa bot-check par rukti thi.
const YT_CLIENTS = [null, 'android_vr', 'tv_downgraded', 'web_embedded', 'tv', 'web_safari', 'mweb', 'tv_simply', 'ios'];
const isYT = (u) => /youtube\.com|youtu\.be/i.test(String(u || ''));

async function runWithClients(args, url, timeoutMs) {
    if (!isYT(url)) return runYtDlp(args, timeoutMs, null);
    let lastErr = null;
    for (const client of YT_CLIENTS) {
        try {
            return await runYtDlp(args, timeoutMs, client);
        } catch (e) {
            lastErr = e;
            console.warn('[QUEEN-YTDLP] client', client || 'default', 'fail:', String(e.message).slice(0, 160));
            // Bot-check / 403 ke ilawa wali ghalti par baqi client bhi nahi chalenge
            if (!/not a bot|sign in to confirm|http error 403|forbidden|requested format|no video formats|po token|login required/i.test(e.message)) break;
        }
    }
    throw lastErr || new Error('yt-dlp failed');
}

function pickFile(dir) {
    const files = fs.readdirSync(dir).map(f => path.join(dir, f))
        .filter(f => fs.statSync(f).isFile() && !f.endsWith('.part'));
    files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    return files[0] || null;
}

// ---- JioSaavn fallback (pure-JS DES, node crypto mein des-ecb band hai) ----
const IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
const FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
const E = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
const P = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
const PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
const PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
const SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
const SBOX = [
 [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
 [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
 [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
 [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
 [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
 [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
 [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
 [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11]
];
function permute(bits, table) { return table.map(i => bits[i - 1]); }
function bytesToBits(buf) { const bits = []; for (const b of buf) for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1); return bits; }
function bitsToBytes(bits) { const out = []; for (let i = 0; i < bits.length; i += 8) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; out.push(v); } return Buffer.from(out); }
function desDecryptBlock(block, subkeys) {
    let bits = permute(bytesToBits(block), IP);
    let L = bits.slice(0, 32), R = bits.slice(32);
    for (let round = 15; round >= 0; round--) {
        const expanded = permute(R, E);
        const x = expanded.map((b, i) => b ^ subkeys[round][i]);
        let sOut = [];
        for (let s = 0; s < 8; s++) {
            const chunk = x.slice(s * 6, s * 6 + 6);
            const row = (chunk[0] << 1) | chunk[5];
            const col = (chunk[1] << 3) | (chunk[2] << 2) | (chunk[3] << 1) | chunk[4];
            const v = SBOX[s][row * 16 + col];
            for (let i = 3; i >= 0; i--) sOut.push((v >> i) & 1);
        }
        const f = permute(sOut, P);
        const newR = L.map((b, i) => b ^ f[i]);
        L = R; R = newR;
    }
    return bitsToBytes(permute([...R, ...L], FP));
}
function desDecryptECB(base64, keyStr) {
    const keyBits = permute(bytesToBits(Buffer.from(keyStr, 'utf8')), PC1);
    let C = keyBits.slice(0, 28), D = keyBits.slice(28);
    const subkeys = [];
    for (const shift of SHIFTS) {
        C = [...C.slice(shift), ...C.slice(0, shift)];
        D = [...D.slice(shift), ...D.slice(0, shift)];
        subkeys.push(permute([...C, ...D], PC2));
    }
    const data = Buffer.from(base64, 'base64');
    const blocks = [];
    for (let i = 0; i + 8 <= data.length; i += 8) blocks.push(desDecryptBlock(data.slice(i, i + 8), subkeys));
    let out = Buffer.concat(blocks);
    const pad = out[out.length - 1];
    if (pad > 0 && pad <= 8) out = out.slice(0, out.length - pad);
    return out.toString('utf8');
}

function cleanTitle(t) {
    return String(t || '')
        .replace(/\|.*$/s, ' ')
        .replace(/[\[\](){}]/g, ' ')
        .replace(/\b(official|lyrical|lyrics|video|audio|song|full|hd|4k|mp3|remix video|visualizer|status)\b/gi, ' ')
        .replace(/\s+/g, ' ').trim();
}

async function saavnAudio(query) {
    const q = cleanTitle(query);
    if (!q) throw new Error('Saavn: khali query');
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
    const searchUrl = 'https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=5&q=' + encodeURIComponent(q);
    const sRes = await fetch(searchUrl, { headers });
    if (!sRes.ok) throw new Error('Saavn search ' + sRes.status);
    const sData = await sRes.json();
    const results = (sData && sData.results) || [];
    if (!results.length) throw new Error('Saavn par song nahi mila: ' + q);
    const id = results[0].id;
    const dUrl = 'https://www.jiosaavn.com/api.php?__call=song.getDetails&_format=json&_marker=0&api_version=4&ctx=web6dot0&pids=' + encodeURIComponent(id);
    const dRes = await fetch(dUrl, { headers });
    if (!dRes.ok) throw new Error('Saavn details ' + dRes.status);
    const dData = await dRes.json();
    const song = dData && dData.songs && dData.songs[0];
    const enc = song && song.more_info && song.more_info.encrypted_media_url;
    if (!enc) throw new Error('Saavn download link nahi mila');
    let mediaUrl = desDecryptECB(enc, '38346591');
    mediaUrl = mediaUrl.replace('_96.mp4', '_160.mp4');
    const mRes = await fetch(mediaUrl, { headers });
    if (!mRes.ok) throw new Error('Saavn file ' + mRes.status);
    const buf = Buffer.from(await mRes.arrayBuffer());
    if (buf.length < 50000) throw new Error('Saavn file chhoti hai');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-saavn-'));
    const raw = path.join(dir, 'song.m4a');
    fs.writeFileSync(raw, buf);
    // mp3 mein badlo taake WhatsApp par sahi chale
    const mp3 = path.join(dir, 'song.mp3');
    try {
        await new Promise((resolve, reject) => {
            execFile('ffmpeg', ['-y', '-i', raw, '-vn', '-codec:a', 'libmp3lame', '-q:a', '4', mp3],
                { timeout: 120000 }, (err) => err ? reject(err) : resolve());
        });
        fs.rmSync(raw, { force: true });
        console.log('[QUEEN-YTDLP] Saavn se song mila:', song.title);
        return { file: mp3, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
    } catch {
        return { file: raw, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
    }
}

async function downloadAudioFile(url, query) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-play-'));
    try {
        await runWithClients(['-x', '--audio-format', 'mp3', '--audio-quality', '5',
            '--max-filesize', '60M', '-o', path.join(dir, 'audio.%(ext)s'), url], url);
        const file = pickFile(dir);
        if (!file) throw new Error('No audio file');
        return { file, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
    } catch (ytErr) {
        fs.rmSync(dir, { recursive: true, force: true });
        console.warn('[QUEEN-YTDLP] YouTube fail, Saavn try:', String(ytErr.message).slice(0, 160));
        try {
            return await saavnAudio(query || url);
        } catch (saavnErr) {
            console.warn('[QUEEN-YTDLP] Saavn fail, SoundCloud try:', saavnErr.message);
            const q = cleanTitle(query);
            if (!q) throw ytErr;
            const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-sc-'));
            try {
                await runYtDlp(['-x', '--audio-format', 'mp3', '--audio-quality', '5',
                    '--max-filesize', '60M', '-o', path.join(dir2, 'audio.%(ext)s'), 'scsearch1:' + q], 180000, null);
                const file = pickFile(dir2);
                if (!file) throw new Error('SoundCloud par nahi mila');
                return { file, cleanup: () => { try { fs.rmSync(dir2, { recursive: true, force: true }); } catch {} } };
            } catch (scErr) {
                fs.rmSync(dir2, { recursive: true, force: true });
                throw new Error('YouTube: ' + String(ytErr.message).slice(0, 120) + ' | Saavn: ' + saavnErr.message);
            }
        }
    }
}

async function dmMetadataHls(id, maxHeight, dir) {
    // yt-dlp ke baghair: player metadata se HLS manifest, ffmpeg se mp4.
    const res = await fetch('https://www.dailymotion.com/player/metadata/video/' + id,
        { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } });
    if (!res.ok) throw new Error('DM metadata ' + res.status);
    const data = await res.json();
    const auto = data && data.qualities && data.qualities.auto && data.qualities.auto[0];
    if (!auto || !auto.url) throw new Error('DM stream link nahi mila');
    const out = path.join(dir, 'video.mp4');
    await new Promise((resolve, reject) => {
        execFile('ffmpeg', ['-y', '-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            '-headers', 'Referer: https://www.dailymotion.com/\r\n',
            '-i', auto.url,
            '-map', '0:v:0', '-map', '0:a:0?',
            '-vf', `scale=-2:'min(${maxHeight},ih)'`,
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
            '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
            '-t', '1800', out],
            { timeout: 300000, maxBuffer: 1024 * 1024 * 8 },
            (err, stdout, stderr) => err ? reject(new Error('DM ffmpeg: ' + String(stderr || err.message).trim().split('\n').slice(-2).join(' ').slice(-250))) : resolve());
    });
    if (!fs.existsSync(out) || fs.statSync(out).size < 50000) throw new Error('DM file chhoti hai');
    return out;
}

async function dailymotionVideo(query, durationSec, maxHeight) {
    const q = cleanTitle(query);
    if (!q) throw new Error('Dailymotion: khali query');
    const api = 'https://api.dailymotion.com/videos?search=' + encodeURIComponent(q) +
        '&fields=id,title,duration&limit=10&sort=relevance';
    const res = await fetch(api, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error('Dailymotion search ' + res.status);
    const data = await res.json();
    const list = (data && data.list) || [];
    if (!list.length) throw new Error('Dailymotion par video nahi mili: ' + q);
    const words = q.toLowerCase().split(/\s+/).filter(w => w.length > 2);
    const scored = list.map(v => {
        const title = String(v.title || '').toLowerCase();
        let score = words.filter(w => title.includes(w)).length * 10;
        if (durationSec && v.duration) {
            const diff = Math.abs(v.duration - durationSec);
            if (diff <= 15) score += 20; else if (diff <= 45) score += 8; else score -= 10;
        }
        if (v.duration && v.duration < 45 && (!durationSec || durationSec >= 60)) score -= 15;
        return { v, score };
    }).filter(x => x.score >= 10).sort((a, b) => b.score - a.score).slice(0, 3);
    if (!scored.length) throw new Error('Dailymotion par sahi video nahi mili: ' + q);
    let lastErr = null;
    for (const { v: best } of scored) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-dm-'));
        try {
            let file = null;
            try {
                file = await dmMetadataHls(best.id, maxHeight, dir);
            } catch (hlsErr) {
                console.warn('[QUEEN-YTDLP] DM HLS fail, yt-dlp try:', String(hlsErr.message).slice(0, 160));
                await runYtDlp(['-f', `best[height<=${maxHeight}]/best`,
                    '--merge-output-format', 'mp4', '--max-filesize', '100M',
                    '-o', path.join(dir, 'video.%(ext)s'),
                    'https://www.dailymotion.com/video/' + best.id], 300000, null);
                file = pickFile(dir);
            }
            if (!file) throw new Error('Dailymotion file nahi bani');
            console.log('[QUEEN-YTDLP] Dailymotion se video mili:', best.title);
            return { file, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
        } catch (e) {
            lastErr = e;
            console.warn('[QUEEN-YTDLP] DM candidate fail:', best.id, String(e.message).slice(0, 160));
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
    throw lastErr || new Error('Dailymotion fail');
}

async function downloadVideoFile(url, maxHeight, query, durationSec) {
    const h = maxHeight || 480;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-video-'));
    try {
        await runWithClients(['-f', `best[ext=mp4][height<=${h}]/best[height<=${h}]/best`,
            '--merge-output-format', 'mp4', '--max-filesize', '100M',
            '-o', path.join(dir, 'video.%(ext)s'), url], url);
        const file = pickFile(dir);
        if (!file) throw new Error('No video file');
        return { file, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
    } catch (ytErr) {
        fs.rmSync(dir, { recursive: true, force: true });
        if (!query) throw ytErr;
        console.warn('[QUEEN-YTDLP] YouTube video fail, Dailymotion try:', String(ytErr.message).slice(0, 160));
        try {
            return await dailymotionVideo(query, durationSec, h);
        } catch (dmErr) {
            throw new Error('YouTube: ' + String(ytErr.message).slice(0, 120) + ' | Dailymotion: ' + dmErr.message);
        }
    }
}

async function downloadAnyVideo(url) {
    return downloadVideoFile(url, 720);
}

module.exports = { downloadAudioFile, downloadVideoFile, downloadAnyVideo, runYtDlp, ensureBinary, _desDecryptECB: desDecryptECB, _saavnAudio: saavnAudio };
