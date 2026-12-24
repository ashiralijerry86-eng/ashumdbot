const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function runYtDlp(args, timeoutMs) {
    return new Promise((resolve, reject) => {
        execFile('yt-dlp', ['--extractor-args','youtube:player_client=android,ios,web','--no-warnings', ...args], { timeout: timeoutMs || 180000, maxBuffer: 1024 * 1024 * 8 }, (err, stdout, stderr) => {
            if (err) return reject(new Error(String(stderr || err.message || 'yt-dlp failed').slice(-500)));
            resolve(String(stdout || ''));
        });
    });
}

async function downloadAudioFile(url) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-play-'));
    const out = path.join(dir, 'audio.%(ext)s');
    await runYtDlp(['-x', '--audio-format', 'mp3', '--audio-quality', '5', '--no-playlist', '--max-filesize', '60M', '-o', out, url]);
    const file = fs.readdirSync(dir).map(f => path.join(dir, f)).find(f => fs.statSync(f).isFile());
    if (!file) throw new Error('No audio file');
    return { file, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}

async function downloadVideoFile(url) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queen-video-'));
    const out = path.join(dir, 'video.%(ext)s');
    await runYtDlp(['-f', 'best[ext=mp4][height<=480]/best[height<=480]/best', '--merge-output-format', 'mp4', '--no-playlist', '--max-filesize', '100M', '-o', out, url]);
    const file = fs.readdirSync(dir).map(f => path.join(dir, f)).find(f => fs.statSync(f).isFile());
    if (!file) throw new Error('No video file');
    return { file, cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}

module.exports = { downloadAudioFile, downloadVideoFile };
