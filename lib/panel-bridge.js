// lib/panel-bridge.js — bot process ke andar chalta hai (vv-preload se).
// Panel (panel.js, alag process) ko live connected sockets, channel/group
// auto-join aur message/block/remove actions deta hai. Sirf 127.0.0.1:3002
// par sunta hai; bahar se panel.js token check karke hi action bhejta hai.
const http = require('http');
const fs = require('fs');
const path = require('path');

const STORE = path.join(process.cwd(), 'store');
const SETTINGS_FILE = path.join(STORE, 'panel-settings.json');
const JOINED_FILE = path.join(STORE, 'panel-joined.json');
const sockets = new Map(); // number -> { sock, pn, lid, jid } (sirf connected)

function readJson(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return dflt; } }
function writeJson(f, v) { try { fs.mkdirSync(STORE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch (_) {} }
function settings() { return readJson(SETTINGS_FILE, { channelLink: '', groupLink: '' }); }
function digits(v) { return String(v || '').split(':')[0].replace(/[^0-9]/g, ''); }
// Baileys 7 mein sock.user.id aksar LID hota hai (@lid), asal phone
// number user.phoneNumber (@s.whatsapp.net) mein hota hai. Pehle code id
// ke digits ko hi number samajh kar un par @s.whatsapp.net laga deta tha,
// is liye panel ka message kisi asal WhatsApp par jata hi nahi tha.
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
  return { sock, pn, lid, jid: pn ? pn + '@s.whatsapp.net' : lid, key: pn || digits(lid), kind: pn ? 'pn' : 'lid' };
}
function ownerNumber() {
  try {
    const cfg = require('../config');
    const raw = cfg.OWNER_NUMBER || cfg.OWNER || '';
    return digits(Array.isArray(raw) ? raw[0] : raw);
  } catch (_) { return ''; }
}
function codeOf(link) {
  const m = String(link || '').trim().match(/([A-Za-z0-9_-]{8,})\/?(?:\?.*)?$/);
  return m ? m[1] : '';
}

async function autoJoin(sock, number) {
  const s = settings();
  if (!s.channelLink && !s.groupLink) return;
  const joined = readJson(JOINED_FILE, {});
  const mine = joined[number] || {};
  let changed = false;
  if (s.channelLink && mine.channel !== s.channelLink) {
    try {
      const meta = await sock.newsletterMetadata('invite', codeOf(s.channelLink));
      const jid = meta && (meta.id || meta.jid);
      if (jid) { await sock.newsletterFollow(jid); mine.channel = s.channelLink; changed = true; console.log('[PANEL] channel auto-follow ho gaya:', number.slice(0, 4) + '***'); }
    } catch (e) { console.warn('[PANEL] channel follow fail:', e && e.message); }
  }
  if (s.groupLink && mine.group !== s.groupLink) {
    try {
      await sock.groupAcceptInvite(codeOf(s.groupLink));
      mine.group = s.groupLink; changed = true;
      console.log('[PANEL] group auto-join ho gaya:', number.slice(0, 4) + '***');
    } catch (e) { console.warn('[PANEL] group join fail:', e && e.message); }
  }
  if (changed) { joined[number] = mine; writeJson(JOINED_FILE, joined); }
}

function register(sock) {
  try {
    if (!sock || !sock.ev || sock.__panelBridge) return;
    sock.__panelBridge = true;
    const add = async () => {
      const e = await entryOf(sock);
      if (!e) return;
      sock.__panelKey = e.key;
      sockets.set(e.key, e);
      setTimeout(() => autoJoin(sock, e.key).catch(() => {}), 4000);
    };
    sock.ev.on('connection.update', (u) => {
      if (!u) return;
      if (u.connection === 'open') add().catch(() => {});
      if (u.connection === 'close') {
        const k = sock.__panelKey;
        if (k && sockets.get(k) && sockets.get(k).sock === sock) sockets.delete(k);
      }
    });
    if (sock.user) add().catch(() => {});
  } catch (_) {}
}

function findEntry(number) {
  if (sockets.has(number)) return sockets.get(number);
  for (const e of sockets.values()) if (e.pn === number || digits(e.lid) === number) return e;
  return null;
}
// Message bhejne wala: pehle owner (Ashu) ka apna connected number,
// warna usi number ka apna session (message us ke apne WhatsApp ke
// "Message yourself" mein jayega). Kisi aur paired user ke number se
// message nahi bhejte.
function senderFor(targetEntry) {
  const owner = ownerNumber();
  if (owner && (!targetEntry || targetEntry.pn !== owner)) {
    const oe = findEntry(owner);
    if (oe) return { entry: oe, from: 'owner' };
  }
  if (targetEntry) return { entry: targetEntry, from: 'self' };
  return null;
}

async function action(body) {
  const type = body.type, number = String(body.number || '').replace(/[^0-9]/g, '');
  if (type === 'settings') {
    const s = { channelLink: String(body.channelLink || '').trim(), groupLink: String(body.groupLink || '').trim() };
    writeJson(SETTINGS_FILE, s);
    // Jo pehle se connected hain un par bhi abhi auto-join chalao
    for (const [n, e] of sockets) autoJoin(e.sock, n).catch(() => {});
    return { ok: true, settings: s };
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
    const s = target.sock;
    sockets.delete(target.key);
    try { await s.logout(); } catch (_) { try { s.end && s.end(); } catch (_) {} }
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
      return send(200, { numbers: [...sockets.values()].map((e) => ({ number: e.key, connected: true, kind: e.kind, len: e.key.length })), settings: settings() });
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
  server.listen(3002, '127.0.0.1', () => console.log('[PANEL] bridge 127.0.0.1:3002 par chal raha hai'));
}

module.exports = { register, start };
