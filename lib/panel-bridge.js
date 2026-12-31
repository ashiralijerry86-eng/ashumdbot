// lib/panel-bridge.js — bot process ke andar chalta hai (vv-preload se).
// Panel (panel.js) ko live connected sockets, channels/groups auto-follow/
// auto-join, channel auto-react aur message/block/remove actions deta hai.
// Sirf 127.0.0.1:3002 par sunta hai; bahar se panel.js token check karke
// hi action bhejta hai. Settings Mongo mein persist hoti hain.
const http = require('http');
const fs = require('fs');
const path = require('path');

const STORE = path.join(process.cwd(), 'store');
const SETTINGS_FILE = path.join(STORE, 'panel-settings.json');
const sockets = new Map(); // number -> { sock, pn, lid, jid, since } (sirf connected)
const REACT_EMOJIS = ['❤️', '🔥', '😍', '👍'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return dflt; } }
function writeJson(f, v) { try { fs.mkdirSync(STORE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch (_) {} }
function digits(v) { return String(v || '').split(':')[0].replace(/[^0-9]/g, ''); }
function codeOf(link) {
  const m = String(link || '').trim().match(/([A-Za-z0-9_-]{8,})\/?(?:\?.*)?$/);
  return m ? m[1] : '';
}
function isChannelJid(v) { return /^\d+@newsletter$/.test(String(v || '').trim()); }

// Settings: { channels:[{link,jid}], groups:[{link}], joined:{...} }
// Purani single channelLink/groupLink khud list mein aa jati hai.
function normalizeSettings(raw) {
  const s = raw || {};
  const channels = []; const seenCh = new Set();
  const pushCh = (link, jid, name, dp, metaAt) => {
    link = String(link || '').trim(); jid = String(jid || '').trim();
    if (!link && !jid) return;
    if (channels.some((c) => (link && c.link === link) || (jid && c.jid === jid))) return;
    channels.push({ link: link || jid, jid, name: String(name || ''), dp: String(dp || ''), metaAt: Number(metaAt) || 0 });
  };
  if (Array.isArray(s.channels)) for (const c of s.channels) pushCh(c && c.link, c && c.jid, c && c.name, c && c.dp, c && c.metaAt);
  if (s.channelLink) pushCh(s.channelLink, s.channelJid || '');
  const groups = []; const seenGr = new Set();
  const pushGr = (link, jid, name, dp, metaAt) => {
    link = String(link || '').trim();
    if (!link || seenGr.has(link)) return;
    seenGr.add(link); groups.push({ link, jid: String(jid || ''), name: String(name || ''), dp: String(dp || ''), metaAt: Number(metaAt) || 0 });
  };
  if (Array.isArray(s.groups)) for (const g of s.groups) pushGr(g && g.link, g && g.jid, g && g.name, g && g.dp, g && g.metaAt);
  if (s.groupLink) pushGr(s.groupLink);
  return { channels, groups, joined: (s.joined && typeof s.joined === 'object') ? s.joined : {} };
}
function publicSettings(s) {
  return {
    channels: s.channels, groups: s.groups,
    channelLink: s.channels.length ? s.channels[0].link : '',
    groupLink: s.groups.length ? s.groups[0].link : '',
    reactEmojis: REACT_EMOJIS,
  };
}

let settingsCache = normalizeSettings(readJson(SETTINGS_FILE, {}));
let settingsLoaded = false;
let mongoColPromise = null;
function settingsCol() {
  if (!mongoColPromise) {
    mongoColPromise = (async () => {
      const config = require('../config');
      const { MongoClient } = require('mongodb');
      const client = new MongoClient(config.MONGODB_URL, { serverSelectionTimeoutMS: 8000 });
      await client.connect();
      return client.db(config.DB_NAME || 'queen').collection('panel_settings');
    })().catch((e) => { mongoColPromise = null; throw e; });
  }
  return mongoColPromise;
}
async function loadSettings() {
  if (settingsLoaded) return settingsCache;
  try {
    const col = await settingsCol();
    const doc = await col.findOne({ _id: 'panel' });
    if (doc) {
      settingsCache = normalizeSettings(doc);
      if ((doc.channelLink || doc.groupLink) && !Array.isArray(doc.channels)) {
        await saveSettings().catch(() => {});
      }
    } else if (settingsCache.channels.length || settingsCache.groups.length) {
      await saveSettings().catch(() => {});
    }
    settingsLoaded = true;
  } catch (e) { console.warn('[PANEL] settings Mongo se load nahi hui:', e && e.message); }
  return settingsCache;
}
let saveQueue = Promise.resolve();
// Hamesha maujooda settingsCache ki copy save hoti hai, taake purana
// object reference nayi list ko overwrite na kar de.
function saveSettings() {
  const run = saveQueue.then(() => saveSettingsNow(JSON.parse(JSON.stringify(settingsCache))));
  saveQueue = run.catch(() => {});
  return run;
}
async function saveSettingsNow(s) {
  const norm = normalizeSettings(s);
  const col = await settingsCol();
  await col.updateOne({ _id: 'panel' }, {
    $set: {
      channels: norm.channels, groups: norm.groups, joined: norm.joined,
      channelLink: norm.channels.length ? norm.channels[0].link : '',
      groupLink: norm.groups.length ? norm.groups[0].link : '',
      updatedAt: new Date(),
    },
  }, { upsert: true });
  const doc = await col.findOne({ _id: 'panel' });
  const back = normalizeSettings(doc);
  // Sirf links verify karo: jid saath saath resolve hokar badal sakta hai
  if (JSON.stringify(back.channels.map((c) => c.link)) !== JSON.stringify(norm.channels.map((c) => c.link)) ||
      JSON.stringify(back.groups.map((g) => g.link)) !== JSON.stringify(norm.groups.map((g) => g.link))) {
    throw new Error('save verify nahi hua');
  }
  settingsLoaded = true;
  writeJson(SETTINGS_FILE, norm);
  return settingsCache;
}
function settings() { return settingsCache; }

function pnOf(sock) {
  const u = (sock && sock.user) || {};
  const me = (sock && sock.authState && sock.authState.creds && sock.authState.creds.me) || {};
  if (me.phoneNumber) return digits(me.phoneNumber);
  if (String(me.id || '').endsWith('@s.whatsapp.net')) return digits(me.id);
  if (u.phoneNumber) return digits(u.phoneNumber);
  if (String(u.id || '').endsWith('@s.whatsapp.net')) return digits(u.id);
  return '';
}
function lidOf(sock) {
  const u = (sock && sock.user) || {};
  if (u.lid) return digits(u.lid) + '@lid';
  if (String(u.id || '').endsWith('@lid')) return digits(u.id) + '@lid';
  return '';
}
async function entryOf(sock) {
  let pn = pnOf(sock);
  const lid = lidOf(sock);
  if (!pn && lid) {
    try {
      const mapped = sock.signalRepository && sock.signalRepository.lidMapping
        ? await sock.signalRepository.lidMapping.getPNForLID(lid) : null;
      if (mapped) pn = digits(mapped);
    } catch (_) {}
  }
  if (!pn && !lid) return null;
  return { sock, pn, lid, jid: pn ? pn + '@s.whatsapp.net' : lid, key: pn || digits(lid), kind: pn ? 'pn' : 'lid', since: Date.now() };
}
function ownerNumber() {
  try {
    const cfg = require('../config');
    const raw = cfg.OWNER_NUMBER || cfg.OWNER || '';
    return digits(Array.isArray(raw) ? raw[0] : raw);
  } catch (_) { return ''; }
}

// Android identity par newsletterMetadata ka jawab argo binary hota hai,
// is liye raw mex scan -> metadata -> channel page fetch try karte hain
// (Ashu-MD panel wala hi tareeqa).
const JID_NL_RE = /(120363\d{12})@newsletter/;
function scanForNewsletterJid(node, depth) {
  depth = depth || 0;
  if (!node || depth > 8) return null;
  if (Buffer.isBuffer(node) || node instanceof Uint8Array) {
    const mm = Buffer.from(node).toString('latin1').match(JID_NL_RE);
    return mm ? mm[1] + '@newsletter' : null;
  }
  if (typeof node === 'string') {
    const mm = node.match(JID_NL_RE);
    return mm ? mm[1] + '@newsletter' : null;
  }
  if (Array.isArray(node)) {
    for (const x of node) { const r = scanForNewsletterJid(x, depth + 1); if (r) return r; }
    return null;
  }
  if (typeof node === 'object') {
    if (typeof node.id === 'string' && node.id.endsWith('@newsletter')) return node.id;
    if (typeof node.jid === 'string' && node.jid.endsWith('@newsletter')) return node.jid;
    for (const k of Object.keys(node)) {
      if (k === 'attrs') continue;
      const r = scanForNewsletterJid(node[k], depth + 1);
      if (r) return r;
    }
  }
  return null;
}
function withTimeout(p, ms) {
  let t;
  return Promise.race([Promise.resolve(p),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]
  ).finally(() => clearTimeout(t));
}
async function resolveWithSock(sock, code) {
  if (typeof sock.query === 'function') {
    try {
      const res = await withTimeout(sock.query({
        tag: 'iq',
        attrs: { id: (sock.generateMessageTag ? sock.generateMessageTag() : String(Date.now())), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
        content: [{ tag: 'query', attrs: { query_id: '6620195908089573' }, content: Buffer.from(JSON.stringify({
          variables: { fetch_creation_time: true, fetch_full_image: true, fetch_viewer_metadata: true, input: { key: code, type: 'INVITE' } },
        }), 'utf-8') }],
      }), 8000);
      const jid = scanForNewsletterJid(res);
      if (jid) return jid;
    } catch (e) {
      const jid = scanForNewsletterJid(String((e && e.message) || '')) || scanForNewsletterJid(e && e.data && e.data.preview);
      if (jid) return jid;
    }
  }
  if (typeof sock.newsletterMetadata === 'function') {
    try {
      const meta = await withTimeout(sock.newsletterMetadata('invite', code), 8000);
      const jid = (meta && (meta.id || meta.jid)) || scanForNewsletterJid(meta);
      if (jid && String(jid).endsWith('@newsletter')) return jid;
    } catch (e) {
      const jid = scanForNewsletterJid(String((e && e.message) || '')) || scanForNewsletterJid(e && e.data && e.data.preview);
      if (jid) return jid;
    }
  }
  return '';
}
async function resolveChannelJid(input, onlySock) {
  const v = String(input || '').trim();
  if (isChannelJid(v)) return v;
  const code = codeOf(v);
  if (!code) return '';
  const socks = onlySock ? [onlySock] : [...sockets.values()].map((e) => e.sock);
  for (const sock of socks) {
    const jid = await resolveWithSock(sock, code).catch(() => '');
    if (jid) return jid;
  }
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch('https://whatsapp.com/channel/' + encodeURIComponent(code),
        { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
      const html = await r.text();
      const jid = scanForNewsletterJid(html);
      if (jid) return jid;
    } finally { clearTimeout(t); }
  } catch (_) {}
  return '';
}


// Channel/group naam + DP: WhatsApp page ke og tags + socket metadata.
// Cache: settings mein name/dp/metaAt save, 6 ghante baad refresh.
function decodeHtml(v) {
  return String(v || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).trim();
}
async function fetchOg(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13)' } });
    const html = await r.text();
    const pick = (prop) => {
      const m = html.match(new RegExp('<meta[^>]+property=["\']' + prop + '["\'][^>]+content=["\']([^"\']*)["\']', 'i'))
        || html.match(new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]+property=["\']' + prop + '["\']', 'i'));
      return m ? decodeHtml(m[1]) : '';
    };
    return { name: pick('og:title'), dp: pick('og:image') };
  } finally { clearTimeout(t); }
}
const metaTryAt = new Map();
function metaFresh(item) {
  if (item.name && item.dp && Date.now() - (item.metaAt || 0) < 6 * 3600 * 1000) return true;
  const last = metaTryAt.get(item.link) || 0;
  return Date.now() - last < 10 * 60 * 1000 && !!(item.name || item.dp);
}
async function enrichChannel(ch) {
  if (metaFresh(ch)) return;
  metaTryAt.set(ch.link, Date.now());
  const code = codeOf(ch.link);
  if (code && !isChannelJid(ch.link)) {
    try { const og = await fetchOg('https://whatsapp.com/channel/' + encodeURIComponent(code)); if (og.name) { ch.name = og.name; if (og.dp) ch.dp = og.dp; } } catch (_) {}
  }
  if ((!ch.name || !ch.dp) && ch.jid) {
    for (const e of sockets.values()) {
      try {
        if (!ch.dp && typeof e.sock.profilePictureUrl === 'function') ch.dp = await withTimeout(e.sock.profilePictureUrl(ch.jid, 'image'), 6000) || ch.dp;
        if (!ch.name && typeof e.sock.newsletterMetadata === 'function') {
          const meta = await withTimeout(e.sock.newsletterMetadata('jid', ch.jid), 6000);
          const nm = meta && (meta.name || (meta.thread_metadata && meta.thread_metadata.name && meta.thread_metadata.name.text));
          if (nm) ch.name = String(nm);
        }
      } catch (_) {}
      if (ch.name && ch.dp) break;
    }
  }
  if (ch.name || ch.dp) ch.metaAt = Date.now();
}
async function enrichGroup(gr) {
  if (metaFresh(gr)) return;
  metaTryAt.set(gr.link, Date.now());
  const code = codeOf(gr.link);
  if (code) {
    try { const og = await fetchOg('https://chat.whatsapp.com/' + encodeURIComponent(code)); if (og.name) { gr.name = og.name; if (og.dp) gr.dp = og.dp; } } catch (_) {}
  }
  if ((!gr.name || !gr.dp || !gr.jid) && code) {
    for (const e of sockets.values()) {
      try {
        if (typeof e.sock.groupGetInviteInfo === 'function') {
          const info = await withTimeout(e.sock.groupGetInviteInfo(code), 6000);
          if (info) { if (info.subject) gr.name = String(info.subject); if (info.id) gr.jid = String(info.id); }
        }
        if (!gr.dp && gr.jid && typeof e.sock.profilePictureUrl === 'function') gr.dp = await withTimeout(e.sock.profilePictureUrl(gr.jid, 'image'), 6000) || gr.dp;
      } catch (_) {}
      if (gr.name && gr.dp) break;
    }
  }
  if (gr.name || gr.dp) gr.metaAt = Date.now();
}
async function enrichAll(st) {
  const before = JSON.stringify([st.channels, st.groups]);
  await Promise.all([...st.channels.map((c) => enrichChannel(c).catch(() => {})),
    ...st.groups.map((g) => enrichGroup(g).catch(() => {}))]);
  if (JSON.stringify([st.channels, st.groups]) !== before) saveSettings().catch(() => {});
}

// Ek number ko saare save channels follow + groups join karwao (bari bari)
let joinQueue = Promise.resolve();
function autoJoin(sock, number) {
  const run = joinQueue.then(() => autoJoinNow(sock, number));
  joinQueue = run.catch(() => {});
  return run;
}
async function autoJoinNow(sock, number) {
  const s = await loadSettings();
  if (!s.channels.length && !s.groups.length) return;
  const mine = s.joined[number] || { channels: [], groups: [] };
  mine.channels = Array.isArray(mine.channels) ? mine.channels : [];
  mine.groups = Array.isArray(mine.groups) ? mine.groups : [];
  let changed = false;
  for (const ch of s.channels) {
    if (mine.channels.includes(ch.link)) continue;
    try {
      let jid = ch.jid;
      if (!jid) {
        jid = await resolveChannelJid(ch.link, sock);
        if (jid && !ch.jid) { ch.jid = jid; saveSettings().catch(() => {}); }
      }
      if (jid) {
        await sock.newsletterFollow(jid);
        mine.channels.push(ch.link); changed = true;
        console.log('[PANEL] channel auto-follow ho gaya:', number.slice(0, 4) + '***');
      }
    } catch (e) {
        lastJoinErr = 'channel follow: ' + String((e && e.message) || e).slice(0, 160);
        console.warn('[PANEL] channel follow fail:', e && e.message);
        if (/already|following/i.test(lastJoinErr)) { mine.channels.push(ch.link); changed = true; }
      }
    await sleep(1500);
  }
  for (const gr of s.groups) {
    if (mine.groups.includes(gr.link)) continue;
    try {
      await sock.groupAcceptInvite(codeOf(gr.link));
      mine.groups.push(gr.link); changed = true;
      console.log('[PANEL] group auto-join ho gaya:', number.slice(0, 4) + '***');
    } catch (e) {
        lastJoinErr = 'group join: ' + String((e && e.message) || e).slice(0, 160);
        console.warn('[PANEL] group join fail:', e && e.message);
        if (/already|participant/i.test(lastJoinErr)) { mine.groups.push(gr.link); changed = true; }
      }
    await sleep(1500);
  }
  if (changed) { s.joined[number] = mine; saveSettings().catch(() => {}); }
}
// Channel live updates subscribe: naya post pata chale (auto react ke liye)
async function subscribeChannels(sock) {
  const s = await loadSettings();
  for (const ch of s.channels) {
    if (!ch.jid) continue;
    try { if (typeof sock.subscribeNewsletterUpdates === 'function') await sock.subscribeNewsletterUpdates(ch.jid); } catch (_) {}
    await sleep(300);
  }
}

// Auto react: Channels tab mein lagaya channel — us ki har nayi post par
// har connected/paired number se ek react (kul reacts = connected tadaad).
// Har session apne messages.upsert hook se react karta hai, bari bari
// safe gap ke saath.
const reactSeen = new Set();
let lastJoinErr = '';
async function handleChannelPost(sock, mek) {
  try {
    const jid = mek && mek.key && mek.key.remoteJid;
    if (!jid || !String(jid).endsWith('@newsletter')) return;
    const s = settings();
    if (!s.channels.some((c) => c.jid === jid)) return;
    const serverId = mek.newsletterServerId || (mek.key && mek.key.server_id);
    if (!serverId) return;
    const me = pnOf(sock) || digits(sock.user && sock.user.id);
    const dk = me + '|' + jid + '|' + serverId;
    if (reactSeen.has(dk)) return;
    reactSeen.add(dk);
    if (reactSeen.size > 3000) reactSeen.delete(reactSeen.values().next().value);
    await sleep(3000 + Math.floor(Math.random() * 20000));
    const emoji = REACT_EMOJIS[Math.floor(Math.random() * REACT_EMOJIS.length)];
    if (typeof sock.newsletterReactMessage === 'function') {
      await sock.newsletterReactMessage(jid, String(serverId), emoji);
    } else {
      await sock.sendMessage(jid, { react: { text: emoji, key: mek.key } });
    }
    console.log('[PANEL] channel post par auto react ho gaya:', me.slice(0, 4) + '***', emoji);
  } catch (e) { console.warn('[PANEL] auto react fail:', e && e.message); }
}

function register(sock) {
  try {
    if (!sock || !sock.ev || sock.__panelBridge) return;
    sock.__panelBridge = true;
    const add = async () => {
      const e = await entryOf(sock);
      if (!e) return;
      const old = sockets.get(e.key);
      if (old && old.sock === sock) e.since = old.since;
      sock.__panelKey = e.key;
      sockets.set(e.key, e);
      setTimeout(() => { autoJoin(sock, e.key).catch(() => {}); subscribeChannels(sock).catch(() => {}); }, 4000);
    };
    sock.ev.on('connection.update', (u) => {
      if (!u) return;
      if (u.connection === 'open') add().catch(() => {});
      if (u.connection === 'close') {
        const k = sock.__panelKey;
        if (k && sockets.get(k) && sockets.get(k).sock === sock) sockets.delete(k);
      }
    });
    sock.ev.on('messages.upsert', (up) => {
      try {
        for (const mek of (up && up.messages) || []) handleChannelPost(sock, mek).catch(() => {});
      } catch (_) {}
    });
    if (sock.user) add().catch(() => {});
  } catch (_) {}
}

function findEntry(number) {
  if (sockets.has(number)) return sockets.get(number);
  for (const e of sockets.values()) if (e.pn === number || digits(e.lid) === number) return e;
  return null;
}
function senderFor(targetEntry) {
  const owner = ownerNumber();
  if (owner && (!targetEntry || targetEntry.pn !== owner)) {
    const oe = findEntry(owner);
    if (oe) return { entry: oe, from: 'owner' };
  }
  if (targetEntry) return { entry: targetEntry, from: 'self' };
  return null;
}
function followedCount(s, link, kind) {
  let n = 0;
  for (const key of sockets.keys()) {
    const mine = s.joined[key];
    if (mine && Array.isArray(mine[kind]) && mine[kind].includes(link)) n++;
  }
  return n;
}
async function applyToAll() {
  for (const [n, e] of sockets) { autoJoin(e.sock, n).catch(() => {}); subscribeChannels(e.sock).catch(() => {}); }
}

async function action(body) {
  const type = body.type, number = String(body.number || '').replace(/[^0-9]/g, '');
  const s = await loadSettings();
  if (type === 'settings') {
    const next = normalizeSettings({
      channels: body.channelLink ? [{ link: String(body.channelLink).trim() }] : [],
      groups: body.groupLink ? [{ link: String(body.groupLink).trim() }] : [],
      joined: s.joined,
    });
    for (const ch of next.channels) {
      const old = s.channels.find((c) => c.link === ch.link);
      if (old) { ch.jid = old.jid; ch.name = old.name; ch.dp = old.dp; ch.metaAt = old.metaAt; }
      if (!ch.jid) ch.jid = await resolveChannelJid(ch.link);
    }
    let saved;
    try { settingsCache = next; saved = await saveSettings(); }
    catch (e) { return { ok: false, error: 'Link save nahi hua: ' + String((e && e.message) || e).slice(0, 150) }; }
    applyToAll().catch(() => {});
    return { ok: true, settings: publicSettings(saved) };
  }
  if (type === 'addChannel') {
    const input = String(body.link || '').trim();
    if (!input) return { ok: false, error: 'Channel link likhein' };
    const jid = await resolveChannelJid(input);
    if (s.channels.some((c) => c.link === input || (jid && c.jid === jid))) {
      return { ok: false, error: 'Ye channel pehle se list mein hai' };
    }
    const newCh = { link: input, jid, name: '', dp: '', metaAt: 0 };
    await enrichChannel(newCh).catch(() => {});
    s.channels.push(newCh);
    let saved;
    try { saved = await saveSettings(); }
    catch (e) { return { ok: false, error: 'Channel save nahi hua: ' + String((e && e.message) || e).slice(0, 150) }; }
    applyToAll().catch(() => {});
    return { ok: true, settings: publicSettings(saved) };
  }
  if (type === 'removeChannel') {
    const link = String(body.link || '').trim();
    s.channels = s.channels.filter((c) => c.link !== link && c.jid !== link);
    let saved;
    try { saved = await saveSettings(); }
    catch (e) { return { ok: false, error: 'Channel hataya nahi gaya: ' + String((e && e.message) || e).slice(0, 150) }; }
    return { ok: true, settings: publicSettings(saved) };
  }
  if (type === 'addGroup') {
    const link = String(body.link || '').trim();
    if (!link) return { ok: false, error: 'Group link likhein' };
    if (s.groups.some((g) => g.link === link)) return { ok: false, error: 'Ye group pehle se list mein hai' };
    const newGr = { link, jid: '', name: '', dp: '', metaAt: 0 };
    await enrichGroup(newGr).catch(() => {});
    s.groups.push(newGr);
    let saved;
    try { saved = await saveSettings(); }
    catch (e) { return { ok: false, error: 'Group save nahi hua: ' + String((e && e.message) || e).slice(0, 150) }; }
    applyToAll().catch(() => {});
    return { ok: true, settings: publicSettings(saved) };
  }
  if (type === 'removeGroup') {
    const link = String(body.link || '').trim();
    s.groups = s.groups.filter((g) => g.link !== link);
    let saved;
    try { saved = await saveSettings(); }
    catch (e) { return { ok: false, error: 'Group hataya nahi gaya: ' + String((e && e.message) || e).slice(0, 150) }; }
    return { ok: true, settings: publicSettings(saved) };
  }
  if (type === 'applyAll') {
    s.joined = {};
    await saveSettings().catch(() => {});
    applyToAll().catch(() => {});
    return { ok: true, settings: publicSettings(s) };
  }
  if (!number) return { ok: false, error: 'Number nahi mila' };
  const target = findEntry(number);
  if (!target) return { ok: false, error: 'Ye number abhi connected nahi hai' };
  const jid = target.jid;
  if (type === 'message') {
    const text = String(body.text || '').trim();
    if (!text) return { ok: false, error: 'Message khaali hai' };
    const sender = senderFor(target);
    if (!sender) return { ok: false, error: 'Koi connected number nahi hai message bhejne ke liye' };
    await sender.entry.sock.sendMessage(jid, { text });
    console.log('[PANEL] message WhatsApp par gaya:', target.key.slice(0, 4) + '***', '(' + sender.from + ')');
    return { ok: true, from: sender.from };
  }
  if (type === 'block' || type === 'unblock') {
    const sender = senderFor(target);
    if (!sender || sender.from === 'self') return { ok: false, error: 'Block owner ke number se hoga, owner ka number connected nahi hai' };
    await sender.entry.sock.updateBlockStatus(jid, type);
    return { ok: true };
  }
  if (type === 'remove') {
    const sk = target.sock;
    sockets.delete(target.key);
    try { await sk.logout(); } catch (_) { try { sk.end && sk.end(); } catch (_) {} }
    return { ok: true, wasConnected: true };
  }
  return { ok: false, error: 'Unknown action' };
}

let started = false;
function start() {
  if (started) return; started = true;
  const server = http.createServer((req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url === '/state') {
      return loadSettings().then(async (st) => {
        // Speed: naam/DP enrich background mein, panel jawab us ka wait na kare
        enrichAll(st).catch(() => {});
        const pub = publicSettings(st);
        pub.channels = st.channels.map((c) => ({ ...c, followed: followedCount(st, c.link, 'channels') }));
        pub.groups = st.groups.map((g) => ({ ...g, joined: followedCount(st, g.link, 'groups') }));
        pub.lastJoinErr = lastJoinErr;
        send(200, {
          numbers: [...sockets.values()].map((e) => ({ number: e.key, connected: true, kind: e.kind, len: e.key.length, since: e.since })),
          settings: pub,
          owner: ownerNumber(),
        });
      });
    }
    if (req.url === '/action' && req.method === 'POST') {
      let data = '';
      req.on('data', (c) => { data += c; if (data.length > 20000) req.destroy(); });
      req.on('end', async () => {
        try { send(200, await action(JSON.parse(data || '{}'))); }
        catch (e) { send(200, { ok: false, error: String((e && e.message) || e).slice(0, 200) }); }
      });
      return;
    }
    send(404, { ok: false });
  });
  server.on('error', (e) => console.warn('[PANEL] bridge fail:', e && e.message));
  loadSettings().catch(() => {});
  // Har 10 minute channels/groups dobara check: jo number follow/join
  // reh gaya ho (connection band waghera) wo khud ho jaye.
  setInterval(() => applyToAll().catch(() => {}), 10 * 60 * 1000);
  setTimeout(() => applyToAll().catch(() => {}), 60 * 1000);
  server.listen(3002, '127.0.0.1', () => console.log('[PANEL] bridge 127.0.0.1:3002 par chal raha hai'));
}

module.exports = { register, start, _test: { normalizeSettings, publicSettings, handleChannelPost, sockets, settings, REACT_EMOJIS, enrichChannel, enrichGroup, decodeHtml } };
