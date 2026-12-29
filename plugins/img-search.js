// .img <name> — naam likho, us ki photos aa jayengi (DuckDuckGo image search, Bing backup)
const { cmd } = require('../command');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

async function ddgImages(query) {
    const page = await fetch('https://duckduckgo.com/?q=' + encodeURIComponent(query) + '&iax=images&ia=images',
        { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    const html = await page.text();
    const m = html.match(/vqd=["']?([\d-]+)/);
    if (!m) throw new Error('DDG token nahi mila');
    const res = await fetch('https://duckduckgo.com/i.js?l=us-en&o=json&q=' + encodeURIComponent(query) +
        '&vqd=' + m[1] + '&f=,,,&p=1',
        { headers: { 'User-Agent': UA, 'Referer': 'https://duckduckgo.com/' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('DDG ' + res.status);
    const data = await res.json();
    return ((data && data.results) || []).map(r => r.image).filter(u => /^https:\/\//.test(u || ''));
}

async function bingImages(query) {
    const res = await fetch('https://www.bing.com/images/search?q=' + encodeURIComponent(query) + '&form=HDRSC2',
        { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('Bing ' + res.status);
    const html = await res.text();
    return [...html.matchAll(/murl&quot;:&quot;(https:[^&]+?)&quot;/g)].map(x => x[1].replace(/\\\//g, '/'));
}

cmd({
    pattern: "img",
    alias: ["image", "photo", "pic", "imgsearch"],
    react: "🖼️",
    desc: "Naam likho, photo aa jayegi. Misal: .img sheru",
    category: "search",
    use: ".img <name>",
    filename: __filename
}, async (conn, mek, m, { from, q, reply }) => {
    const query = (q || '').trim();
    if (!query) return reply("🖼️ Naam likhein, photo aa jayegi.\nMisal: *.img sheru*");
    try {
        await conn.sendMessage(from, { react: { text: "⏳", key: mek.key } });
        let urls = [];
        try { urls = await ddgImages(query); } catch (e) { console.warn('[IMG] DDG fail:', e.message); }
        if (!urls.length) {
            try { urls = await bingImages(query); } catch (e) { console.warn('[IMG] Bing fail:', e.message); }
        }
        urls = [...new Set(urls)].slice(0, 12);
        if (!urls.length) {
            await conn.sendMessage(from, { react: { text: "❌", key: mek.key } });
            return reply("❌ Is naam ki photo nahi mili: " + query);
        }
        let sent = 0;
        for (const url of urls) {
            if (sent >= 4) break;
            try {
                const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
                if (!r.ok) continue;
                const type = r.headers.get('content-type') || '';
                if (!type.startsWith('image/')) continue;
                const buf = Buffer.from(await r.arrayBuffer());
                if (buf.length < 5000 || buf.length > 8 * 1024 * 1024) continue;
                await conn.sendMessage(from, {
                    image: buf,
                    caption: sent === 0 ? `🖼️ *${query}*\n\n> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ 𝙌𝙐𝙀𝙀𝙉🦋-MD ⚡*` : undefined
                }, { quoted: mek });
                sent++;
            } catch (e) { /* agli photo try karo */ }
        }
        await conn.sendMessage(from, { react: { text: sent ? "✅" : "❌", key: mek.key } });
        if (!sent) return reply("❌ Photo download nahi ho saki, dobara try karein.");
    } catch (error) {
        console.error("img error:", error);
        reply("❌ Error: " + error.message);
    }
});
