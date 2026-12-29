// lib/yt-dlp.js — Queen-MD download engine (2026-12-29 fix)
// Purana masla: pip wala purana yt-dlp + android/ios client, JS runtime nahi
// tha, is liye YouTube download fail hota tha (search chalti thi, song nahi aata tha).
// Ab: nightly yt-dlp khud download hota hai (ek dafa), Node ko JS runtime
// bana kar dete hain (YouTube challenge solve), default clients use hote hain.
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
        return 'yt-dlp'; // system wala fallback (Dockerfile pip)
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

async function runYtDlp(args, timeoutMs) {
    const bin = await ensureBinary();
    const full = ['--js-runtimes', 'node', '--no-warnings', '--no-playlist',
        ...(process.env.YTDLP_NO_CHECK_CERT ? ['--no-check-certificates'] : []),
        '--socket-timeout', '30', '--retries', '3', '--fragment-retries', '3',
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

function pickFile(dir) {
    const files = fs.readdirSync(dir).map(f => path.join(dir, f))
        .filter(f => fs.statSync(f).isFile() && !f.endsWith('.part'));
    files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    return files[0] || null;
}

async function downloadAudioFile(url) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-play-'));
    try {
        await runYtDlp(['-x', '--audio-format', 'mp3', '--audio-quality', '5',
            '--max-filesize', '60M', '-o', path.join(dir, 'audio.%(ext)s'), url]);
    } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
    const file = pickFile(dir);
    if (!file) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error('No audio file'); }
    return { file, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}

async function downloadVideoFile(url, maxHeight) {
    const h = maxHeight || 480;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-video-'));
    try {
        await runYtDlp(['-f', `best[ext=mp4][height<=${h}]/best[height<=${h}]/best`,
            '--merge-output-format', 'mp4', '--max-filesize', '100M',
            '-o', path.join(dir, 'video.%(ext)s'), url]);
    } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
    const file = pickFile(dir);
    if (!file) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error('No video file'); }
    return { file, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}

// Kisi bhi site ka video (fb/ig/twitter/tiktok/pinterest...) yt-dlp se
async function downloadAnyVideo(url) {
    return downloadVideoFile(url, 720);
}

module.exports = { downloadAudioFile, downloadVideoFile, downloadAnyVideo, runYtDlp, ensureBinary };
