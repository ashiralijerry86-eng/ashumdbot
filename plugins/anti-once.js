const { cmd } = require("../command");
const { extractQuoted, sendRetrieved, attachConn, cacheIncoming } = require("../lib/vv");

const FOOTER = `> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ 𝙌𝙐𝙀𝙀𝙉🦋-MD ⚡*`;
const { resolveChannelJid } = require('../lib/channel');
const positiveKeywords = ["nice", "oho", "good", "cute", "🌝", "💋", "👍", "🌚", "😘", "❤", "😍", "🔥", "👀", "ok", "wow", "super", "💫", "🥰", "babu", "beautiful", "really", "moto", "moti"];
const allowed = (mek, isCreator) => isCreator || mek?.key?.fromMe === true;

cmd({ on: "body" }, async (conn, mek, m, { from, isCreator }) => {
  try {
    attachConn(conn);
    cacheIncoming({ key: mek.key, message: mek.message }, conn).catch(() => {});
    resolveChannelJid(conn);
    if (!allowed(mek, isCreator)) return;
    const bodyText = (m.body || "").trim().toLowerCase();
    if (!positiveKeywords.includes(bodyText)) return;
    const quoted = extractQuoted(mek, m);
    if (!quoted) return;
    await sendRetrieved(conn, mek, m.sender || from, quoted, FOOTER);
  } catch (error) {
    console.error("vv2 Body Listener Error:", error);
  }
});

cmd({
  pattern: "vv2",
  alias: ["nice", "oh", "good", "cute", "🌝", "💋", "👍", "🌚", "😘", "❤", "😍", "🔥", "👀", "ok", "wow", "super", "💫", "🥰"],
  desc: "Owner Only - retrieve quoted message back to user DM",
  category: "owner",
  filename: __filename
}, async (conn, mek, m, { from, isCreator }) => {
  try {
    attachConn(conn);
    if (!allowed(mek, isCreator)) {
      return await conn.sendMessage(from, { text: "*📛 This is an owner command.*" }, { quoted: mek });
    }
    const quoted = extractQuoted(mek, m);
    if (!quoted) {
      return await conn.sendMessage(from, { text: "*🍁 Please reply to a view once message!*" }, { quoted: mek });
    }
    const ok = await sendRetrieved(conn, mek, m.sender || from, quoted, FOOTER);
    if (!ok) {
      return await conn.sendMessage(from, { text: "❌ Only image, video, and audio messages are supported" }, { quoted: mek });
    }
  } catch (error) {
    console.error("vv2 Command Error:", error);
    await conn.sendMessage(from, { text: "❌ Error fetching vv message:\n" + error.message }, { quoted: mek });
  }
});
