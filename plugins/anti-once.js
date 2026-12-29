// .vv2 — Ashu-MD mein .vv2 = vvdm: view-once sirf apne inbox mein.
const { cmd } = require("../command");
const vv = require("../lib/vv");
const { resolveChannelJid } = require('../lib/channel');
const allowed = (mek, isCreator) => isCreator || mek?.key?.fromMe === true;

cmd({ on: "body" }, async (conn, mek, m, { from, isCreator }) => {
  try {
    vv.attach(conn);
    resolveChannelJid(conn);
  } catch (error) {
    console.error("vv2 Body Listener Error:", error);
  }
});

cmd({
  pattern: "vv2",
  alias: ["vvdm", "vvme", "savevo", "vvprivate"],
  react: "👁️",
  desc: "Owner Only - view-once media sirf apne inbox mein",
  category: "owner",
  filename: __filename
}, async (conn, mek, m, { from, isCreator, reply }) => {
  try {
    if (!allowed(mek, isCreator)) return reply("*📛 This is an owner command.*");
    await vv.runVV(conn, mek, m, { from, reply }, true);
  } catch (error) {
    console.error("vv2 Error:", error);
    reply("❌ Error fetching vv message:\n" + error.message);
  }
});
