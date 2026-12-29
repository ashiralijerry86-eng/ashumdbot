// .vv + .antivv — Ashu-MD plugins/vv.js se copy, Queen shape mein.
const { cmd } = require("../command");
const vv = require("../lib/vv");
const { resolveChannelJid } = require('../lib/channel');
const allowed = (mek, isCreator) => isCreator || mek?.key?.fromMe === true;

// Har message par backup attach (asli attach vv-preload socket bante hi
// laga deta hai, Ashu-MD main.js ki tarah main handler se pehle).
cmd({ on: "body" }, async (conn, mek, m, { from, isCreator }) => {
  try {
    vv.attach(conn);
    resolveChannelJid(conn);
    if (!allowed(mek, isCreator)) return;
    const bodyText = (m.body || "").trim().toLowerCase();
    if (!["vv", "viewonce", "retrieve"].includes(bodyText)) return;
    await vv.runVV(conn, mek, m, { from, reply: (t) => conn.sendMessage(from, { text: t }, { quoted: mek }) }, false);
  } catch (error) {
    console.error("vv Body Listener Error:", error);
  }
});

cmd({
  pattern: "vv",
  alias: ["viewonce", "retrive", "retrieve"],
  react: "👁️",
  desc: "Owner Only - view-once photo/video/audio usi chat mein wapas",
  category: "owner",
  filename: __filename
}, async (conn, mek, m, { from, isCreator, reply }) => {
  try {
    if (!allowed(mek, isCreator)) return reply("*📛 This is an owner command.*");
    await vv.runVV(conn, mek, m, { from, reply }, false);
  } catch (error) {
    console.error("vv Error:", error);
    reply("❌ Error fetching vv message:\n" + error.message);
  }
});

cmd({
  pattern: "antivv",
  alias: ["anti-vv", "antiviewonce", "autovv"],
  react: "👁️",
  desc: "Owner Only - har view-once khud owner ke inbox mein save (on/off)",
  category: "owner",
  filename: __filename
}, async (conn, mek, m, { from, isCreator, reply, args }) => {
  try {
    vv.attach(conn);
    if (!allowed(mek, isCreator)) return reply("*📛 This is an owner command.*");
    const num = vv.connNumber(conn);
    const val = String((args && args[0]) || (m.body || "").split(/\s+/)[1] || "").toLowerCase();
    if (val === "on" || val === "enable") {
      vv.antivvSet(num, true);
      return reply("👁️ *ANTI VIEW-ONCE ON*\nAb har view-once aate hi aapke inbox mein save ho jayegi.\nBand: `.antivv off`\n[" + vv.diagStr() + "]");
    }
    if (val === "off" || val === "disable") {
      vv.antivvSet(num, false);
      return reply("👁️ *ANTI VIEW-ONCE OFF*");
    }
    return reply(`👁️ Abhi: *${vv.antivvGet(num) ? 'ON' : 'OFF'}*\n\`.antivv on\` / \`.antivv off\`\nYa kisi view-once par reply karke \`.vv\`\n[${vv.diagStr()}]`);
  } catch (error) {
    console.error("antivv Error:", error);
    reply("❌ Anti-VV error: " + error.message);
  }
});
