const { cmd } = require('../command');
const config = require('../config');

const FOOTER = `> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ ASHU ⚡*`;

cmd({
  pattern: "owner",
  alias: ["creator", "developer"],
  desc: "Get owner contact card",
  category: "main",
  react: "👑",
  filename: __filename
}, async (conn, mek, m, { from, userConfig }) => {
  try {
    const OWNER_NUMBER = userConfig?.OWNER_NUMBER || config.OWNER_NUMBER;
    const OWNER_NAME = config.OWNER_NAME || "𝗔𝗦𝗛𝗨"; // owner naam hamesha config se, purani saved setting QUEEN na aaye
    const TEAM_NAME = "QUEEN-MD TEAM";

    await conn.sendPresenceUpdate("composing", from);

    const vcard =
      'BEGIN:VCARD\n' +
      'VERSION:3.0\n' +
      `FN:${OWNER_NAME}\n` +
      `ORG:${TEAM_NAME};\n` +
      `TEL;type=CELL;type=VOICE;waid=${OWNER_NUMBER}:${'+' + OWNER_NUMBER}\n` +
      `NOTE:👤 *Owner Info*\n\n*Name:* ${OWNER_NAME}\n*Number:* +${OWNER_NUMBER}\n\n${FOOTER}\n` +
      'END:VCARD';

    await conn.sendMessage(from, {
      contacts: {
        displayName: OWNER_NAME,
        contacts: [{ vcard }]
      }
    }, { quoted: mek });

    await conn.sendMessage(from, { react: { text: "✅", key: mek.key } });

  } catch (e) {
    console.error("Error sending contact:", e);
    await conn.sendMessage(from, { react: { text: "❌", key: mek.key } });
  }
});
