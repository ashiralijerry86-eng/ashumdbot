const { cmd } = require('../command');
const yts = require('yt-search');
const fs = require('fs');
const { downloadAudioFile } = require('../lib/yt-dlp');

cmd({
    pattern: "play",
    alias: ["song", "music"],
    react: "🎧",
    desc: "Download music from YouTube",
    category: "download",
    filename: __filename
}, async (conn, mek, m, { from, reply, q, text }) => {
    const query = String(q || text || "").trim();
    if (!query) return reply("🎧 *Play Music*\n\nUse:\n.play song name\n.play YouTube link");
    let dl = null;
    try {
        let video = null;
        const isYT = /youtube\.com|youtu\.be/i.test(query);
        if (isYT) {
            video = { title: "YouTube Song", url: query, timestamp: "N/A", views: 0 };
            try { const s = await yts(query); if (s.videos && s.videos[0]) video = s.videos[0]; } catch {}
        } else {
            const s = await yts(query);
            if (!s.videos || !s.videos.length) return reply("❌ No song found.");
            video = s.videos[0];
        }
        await conn.sendMessage(from, { text: `🎧 *Now Playing*\n\n🎵 *${video.title}*\n⏱️ *Duration:* ${video.timestamp || "N/A"}\n⏳ *Please wait...*` }, { quoted: mek });
        dl = await downloadAudioFile(video.url, isYT ? video.title : (video.title || query));
        await conn.sendMessage(from, { audio: fs.readFileSync(dl.file), mimetype: 'audio/mpeg', fileName: 'song.mp3', ptt: false }, { quoted: mek });
    } catch (err) {
        console.error("PLAY ERROR:", err.message);
        return reply("⚠️ Song download nahi ho saka: " + String(err.message).slice(0,200));
    } finally {
        if (dl) dl.cleanup();
    }
});
