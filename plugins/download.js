const cheerio = require("cheerio");
const axios = require("axios");
const { cmd, commands } = require('../command');
const fs = require("fs");
const { downloadAnyVideo } = require("../lib/yt-dlp");

cmd({
  pattern: "ig7",
  alias: ["insta8", "Instagram9"],
  desc: "To download Instagram videos.",
  react: "🎥",
  category: "download",
  filename: __filename
}, async (conn, m, store, { from, q, reply }) => {
  try {
    if (!q || !q.startsWith("http")) {
      return reply("❌ Please provide a valid Instagram link.");
    }

    await conn.sendMessage(from, {
      react: { text: "⏳", key: m.key }
    });

    const response = await axios.get(`https://adeel-xtech-api.vercel.app/api/igdl?url=${encodeURIComponent(q)}`, { timeout: 30000 });
    const data = response.data;
    const downloadUrl = data && data.result && data.result[0] && data.result[0].download_url;

    if (!data || !data.status || !downloadUrl) {
      return reply("⚠️ Failed to fetch Instagram video. Please check the link and try again.");
    }

    await conn.sendMessage(from, {
      video: { url: downloadUrl },
      mimetype: "video/mp4",
      caption: "📥 *Instagram Video Downloaded Successfully!*"
    }, { quoted: m });

  } catch (error) {
    console.error("Error:", error);
    reply("❌ An error occurred while processing your request. Please try again.");
  }
});


// twitter-dl

cmd({
  pattern: "twitter",
  alias: ["tweet", "twdl"],
  desc: "Download Twitter videos",
  category: "download",
  filename: __filename
}, async (conn, m, store, {
  from,
  quoted,
  q,
  reply
}) => {
  try {
    if (!q || !q.startsWith("https://")) {
      return conn.sendMessage(from, { text: "❌ Please provide a valid Twitter URL." }, { quoted: m });
    }

    await conn.sendMessage(from, {
      react: { text: '⏳', key: m.key }
    });

    let dl = null;
    try {
      dl = await downloadAnyVideo(q.trim());
      await conn.sendMessage(from, {
        video: fs.readFileSync(dl.file),
        mimetype: "video/mp4",
        caption: "📥 *Twitter Video Downloaded!*\n\n> 🎀 *ᴘᴏᴡᴇʀᴇᴅ ʙʏ ϙᴜᴇᴇɴ-ᴍᴅ* 👑"
      }, { quoted: m });
      await conn.sendMessage(from, { react: { text: '✅', key: m.key } });
    } finally { if (dl) dl.cleanup(); }

  } catch (error) {
    console.error("Twitter Error:", error.message);
    reply("❌ Twitter video download nahi ho saka: " + String(error.message).slice(0,200));
  }
});

// MediaFire-dl
cmd({
  pattern: "mediafire",
  alias: ["mfire", "mf"],
  desc: "To download MediaFire files.",
  react: "📥",
  category: "download",
  filename: __filename
}, async (conn, m, store, {
  from,
  q,
  reply
}) => {
  try {
    if (!q) {
      return reply("❌ Please provide a valid MediaFire link.\n\nExample: .mediafire https://www.mediafire.com/file/...");
    }

    if (!q.includes("mediafire.com")) {
      return reply("⚠️ Invalid link! Please send a valid MediaFire URL.");
    }

    await conn.sendMessage(from, {
      react: { text: "⏳", key: m.key }
    });

    const apiUrl = `https://arslan-apis-v2.vercel.app/download/mfire?url=${encodeURIComponent(q)}`;
    const response = await axios.get(apiUrl, { timeout: 30000 });

    const data = response.data;

    if (!data || !data.status || !data.result) {
      return reply("⚠️ Failed to fetch MediaFire download link.");
    }

    const {
      fileName,
      size,
      fileType,
      date,
      dl_link
    } = data.result;

    if (!dl_link) {
      return reply("❌ Download link not found in the response.");
    }

    await conn.sendMessage(from, {
      react: { text: "⬆️", key: m.key }
    });

    const caption = 
`╭━━━⪨ 🎀 𝐌𝐄𝐃𝐈𝐀𝐅𝐈𝐑𝐄 🎀 ⪩━━━╮

  📄 ‣ 𝐍𝐚𝐦𝐞 : ${fileName || "Unknown"}
  🏋️ ‣ 𝐒𝐢𝐳𝐞 : ${size || "N/A"}
  📦 ‣ 𝐓𝐲𝐩𝐞 : ${fileType || "application/octet-stream"}
  📅 ‣ 𝐃𝐚𝐭𝐞 : ${date || "N/A"}

╰━━━━━━━━━━━━━━━━━━━━━━╯

> 🎀 *ᴘᴏᴡᴇʀᴇᴅ ʙʏ ϙᴜᴇᴇɴ-ᴍᴅ* 👑`;

    await conn.sendMessage(from, {
      document: { url: dl_link },
      mimetype: fileType || "application/octet-stream",
      fileName: fileName || "MediaFire_Download",
      caption: caption
    }, { quoted: m });

    await conn.sendMessage(from, {
      react: { text: "✅", key: m.key }
    });

  } catch (error) {
    console.error("MediaFire Error:", error);
    reply("❌ An error occurred while processing your request. Please try again later.");
    try {
      await conn.sendMessage(from, { react: { text: "❌", key: m.key } });
    } catch {}
  }
});

// apk-dl

cmd({
  pattern: "apk",
  desc: "Download APK from Aptoide.",
  category: "download",
  filename: __filename
}, async (conn, m, store, {
  from,
  quoted,
  q,
  reply
}) => {
  try {
    if (!q) {
      return reply("❌ Please provide an app name to search.");
    }

    await conn.sendMessage(from, { react: { text: "⏳", key: m.key } });

    const apiUrl = `https://ws75.aptoide.com/api/7/apps/search/query=${q}/limit=1`;
    const response = await axios.get(apiUrl);
    const data = response.data;

    if (!data || !data.datalist || !data.datalist.list.length) {
      return reply("⚠️ No results found for the given app name.");
    }

    const app = data.datalist.list[0];
    const appSize = (app.size / 1048576).toFixed(2);

    const caption = 
`╭━━━⪨ 🎀 𝐀𝐏𝐊 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐑 🎀 ⪩━━━╮

  📦 ‣ 𝐍𝐚𝐦𝐞      : ${app.name}
  🏋️ ‣ 𝐒𝐢𝐳𝐞      : ${appSize} MB
  📦 ‣ 𝐏𝐚𝐜𝐤𝐚𝐠𝐞   : ${app.package}
  📅 ‣ 𝐔𝐩𝐝𝐚𝐭𝐞𝐝   : ${app.updated}
  👨‍💻 ‣ 𝐃𝐞𝐯𝐞𝐥𝐨𝐩𝐞𝐫 : ${app.developer.name}

╰━━━━━━━━━━━━━━━━━━━━━━╯

> 🎀 *ᴘᴏᴡᴇʀᴇᴅ ʙʏ ϙᴜᴇᴇɴ-ᴍᴅ* 👑`;

    await conn.sendMessage(from, { react: { text: "⬆️", key: m.key } });

    await conn.sendMessage(from, {
      document: { url: app.file.path_alt },
      fileName: `${app.name}.apk`,
      mimetype: "application/vnd.android.package-archive",
      caption: caption
    }, { quoted: m });

    await conn.sendMessage(from, { react: { text: "✅", key: m.key } });

  } catch (error) {
    console.error("Error:", error);
    reply("❌ An error occurred while fetching the APK. Please try again.");
  }
});

// G-Drive-DL

cmd({
    pattern: "gdrive",
    desc: "Download Google Drive files",
    react: "🌐",
    category: "download",
    filename: __filename
}, async (conn, m, store, { from, q, reply }) => {
    try {
        if (!q) return reply("❌ Please provide a valid Google Drive link.");

        await conn.sendMessage(from, { react: { text: "⬇️", key: m.key } });

        const idMatch = q.match(/\/file\/d\/([\w-]+)/) || q.match(/[?&]id=([\w-]+)/);
        if (!idMatch) return reply("⚠️ Drive file link theek nahi. File share link bhejein.");
        const fileName = "drive-file";
        const downloadUrl = `https://drive.google.com/uc?export=download&id=${idMatch[1]}&confirm=t`;

        await conn.sendMessage(from, {
            document: { url: downloadUrl },
            fileName: fileName,
            mimetype: "application/octet-stream",
            caption: `╭━━━⪨ 🎀 𝐆𝐃𝐑𝐈𝐕𝐄 🎀 ⪩━━━╮

  📄 ‣ 𝐍𝐚𝐦𝐞 : ${fileName}

╰━━━━━━━━━━━━━━━━━━━━━━╯

> 🎀 *ᴘᴏᴡᴇʀᴇᴅ ʙʏ ϙᴜᴇᴇɴ-ᴍᴅ* 👑`
        }, { quoted: m });

        await conn.sendMessage(from, { react: { text: "✅", key: m.key } });

    } catch (e) {
        console.log("GDrive Error:", e.message);
        reply("❌ Error fetching the file. Please try again.");
    }
});
