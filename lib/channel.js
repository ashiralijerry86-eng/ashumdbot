'use strict';
// Ashu ka QUEEN MD channel. JID link se seedha nahi milta, bot khud
// newsletterMetadata('invite', code) se resolve karke cache kar leta hai.
const CHANNEL_LINK = 'https://whatsapp.com/channel/0029VbD9LYzGehEHsC9z552d';
const CHANNEL_INVITE = '0029VbD9LYzGehEHsC9z552d';
const CHANNEL_NAME = 'QUEEN MD';

let cachedJid = null;
let resolving = null;
let lastFailAt = 0; // fail ho to 5 minute dobara try mat karo (har command slow hota tha)

// Shared object: plugins isay import karte hain, resolve hote hi
// forwardedNewsletterMessageInfo is mein bhar jata hai (View channel button).
const contextInfo = {
    forwardingScore: 999,
    isForwarded: true,
};

async function resolveChannelJid(conn) {
    if (cachedJid) return cachedJid;
    if (resolving) return resolving;
    if (Date.now() - lastFailAt < 5 * 60 * 1000) return null;
    if (!conn || typeof conn.newsletterMetadata !== 'function') return null;
    resolving = (async () => {
        try {
            const meta = await conn.newsletterMetadata('invite', CHANNEL_INVITE);
            if (meta && meta.id) {
                cachedJid = meta.id;
                contextInfo.forwardedNewsletterMessageInfo = {
                    newsletterJid: cachedJid,
                    newsletterName: CHANNEL_NAME,
                    serverMessageId: 143,
                };
                console.log('[QUEEN-CHANNEL] resolved', cachedJid);
            }
        } catch (e) {
            lastFailAt = Date.now();
            console.warn('[QUEEN-CHANNEL] resolve fail:', e.message);
        } finally {
            resolving = null;
        }
        return cachedJid;
    })();
    return resolving;
}

async function channelContext(conn, sender) {
    await resolveChannelJid(conn);
    const ctx = { forwardingScore: 999, isForwarded: true };
    if (sender) ctx.mentionedJid = [sender];
    if (cachedJid) {
        ctx.forwardedNewsletterMessageInfo = {
            newsletterJid: cachedJid,
            newsletterName: CHANNEL_NAME,
            serverMessageId: 143,
        };
    }
    return ctx;
}

module.exports = { CHANNEL_LINK, CHANNEL_INVITE, CHANNEL_NAME, contextInfo, resolveChannelJid, channelContext };
