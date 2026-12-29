const { cmd } = require("../command");
const { extractQuoted, sendRetrieved, attachConn, cacheIncoming, antivvGet, antivvSet, connNumber, diagStr } = require("../lib/vv");

const FOOTER = `> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ 𝙌𝙐𝙀𝙀𝙉🦋-MD ⚡*`;
const { resolveChannelJid } = require('../lib/channel');
const VV_TRIGGERS = ["vv", "viewonce", "retrive", "retrieve"];
const allowed = (mek, isCreator) => isCreator || mek?.key?.fromMe === true;

// Har message par: cache listener lagao + ye message khud view-once hai
// to abhi download karke cache kar lo (baad mein .vv wahi se bhejega).
cmd({ on: "body" }, async (conn, mek, m, { from, isCreator }) => {
  try {
    attachConn(conn);
    cacheIncoming({ key: mek.key, message: mek.message }, conn).catch(() => {});
    resolveChannelJid(conn);
    if (!allowed(mek, isCreator)) return;
    const bodyText = (m.body || "").trim().toLowerCase();
    if (!VV_TRIGGERS.includes(bodyText)) return;
    const quoted = extractQuoted(mek, m);
    if (!quoted) return;
    await sendRetrieved(conn, mek, from, quoted, FOOTER);
  } catch (error) {
    console.error("vv Body Listener Error:", error);
  }
});

cmd({
  pattern: "vv",
  alias: ["viewonce", "retrive", "retrieve"],
  react: "🐳",
  desc: "Owner Only - retrieve view once / quoted media",
  category: "owner",
  filename: __filename
}, async (conn, mek, m, { from, isCreator, reply }) => {
  try {
    attachConn(conn);
    if (!allowed(mek, isCreator)) return reply("*📛 This is an owner command.*");
    const quoted = extractQuoted(mek, m);
    if (!quoted) return reply("*🍁 Please reply to a view once / image / video / audio message!*");
    const ok = await sendRetrieved(conn, mek, from, quoted, FOOTER);
    if (!ok) return reply("❌ Only image, video, and audio messages are supported");
  } catch (error) {
    console.error("vv Error:", error);
    reply("❌ Error fetching vv message:\n" + error.message);
  }
});

cmd({
  pattern: "antivv",
  alias: ["anti-vv", "antiviewonce"],
  react: "👁️",
  desc: "Owner Only - view-once photo/video khud khul kar aa jaye (on/off)",
  category: "owner",
  filename: __filename
}, async (conn, mek, m, { from, isCreator, reply, args }) => {
  try {
    attachConn(conn);
    if (!allowed(mek, isCreator)) return reply("*📛 This is an owner command.*");
    const num = connNumber(conn);
    const val = String((args && args[0]) || (m.body || "").split(/\s+/)[1] || "").toLowerCase();
    if (val !== "on" && val !== "off") {
      return reply(`👁️ *Anti-VV:* ${antivvGet(num) ? "ON ✅" : "OFF ❌"}\nUse: *.antivv on* / *.antivv off*`);
    }
    antivvSet(num, val === "on");
    return reply(val === "on"
      ? "✅ *Anti-VV ON ho gaya.*\nAb jo bhi view-once photo/video aayegi, khud khul kar isi chat mein aa jayegi.\n[" + diagStr() + "]"
      : "❌ *Anti-VV OFF ho gaya.*");
  } catch (error) {
    console.error("antivv Error:", error);
    reply("❌ Anti-VV error: " + error.message);
  }
});
