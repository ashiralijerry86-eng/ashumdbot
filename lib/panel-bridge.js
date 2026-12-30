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
const sockets = new Map(); // number -> sock (sirf connected)

function readJson(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return dflt; } }
function writeJson(f, v) { try { fs.mkdirSync(STORE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch (_) {} }
function settings() { return readJson(SETTINGS_FILE, { channelLink: '', groupLink: '' }); }
function numOf(sock) {
  const id = (sock && sock.user && sock.user.id) || '';
  return String(id).split(':')[0].replace(/[^0-9]/g, '');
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
    sock.ev.on('connection.update', (u) => {
      if (!u) return;
      if (u.connection === 'open') {
        const n = numOf(sock);
        if (n) { sockets.set(n, sock); setTimeout(() => autoJoin(sock, n).catch(() => {}), 4000); }
      }
      if (u.connection === 'close') {
        const n = numOf(sock);
        if (n && sockets.get(n) === sock) sockets.delete(n);
      }
    });
    const n = numOf(sock);
    if (n && sock.user) sockets.set(n, sock);
  } catch (_) {}
}

function senderFor(target) {
  for (const [n, s] of sockets) if (n !== target) return s;
  return sockets.get(target) || null;
}

async function action(body) {
  const type = body.type, number = String(body.number || '').replace(/[^0-9]/g, '');
  if (type === 'settings') {
    const s = { channelLink: String(body.channelLink || '').trim(), groupLink: String(body.groupLink || '').trim() };
    writeJson(SETTINGS_FILE, s);
    // Jo pehle se connected hain un par bhi abhi auto-join chalao
    for (const [n, sock] of sockets) autoJoin(sock, n).catch(() => {});
    return { ok: true, settings: s };
  }
  if (!number) return { ok: false, error: 'Number nahi mila' };
  const jid = number + '@s.whatsapp.net';
  if (type === 'message') {
    const text = String(body.text || '').trim();
    if (!text) return { ok: false, error: 'Message khaali hai' };
    const s = senderFor(number);
    if (!s) return { ok: false, error: 'Koi connected number nahi hai message bhejne ke liye' };
    await s.sendMessage(jid, { text });
    return { ok: true };
  }
  if (type === 'block' || type === 'unblock') {
    const s = senderFor(number);
    if (!s) return { ok: false, error: 'Koi connected number nahi hai' };
    await s.updateBlockStatus(jid, type);
    return { ok: true };
  }
  if (type === 'remove') {
    const s = sockets.get(number);
    if (s) {
      sockets.delete(number);
      try { await s.logout(); } catch (_) { try { s.end && s.end(); } catch (_) {} }
    }
    return { ok: true, wasConnected: !!s };
  }
  return { ok: false, error: 'Unknown action' };
}

let started = false;
function start() {
  if (started) return; started = true;
  const server = http.createServer((req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url === '/state') {
      return send(200, { numbers: [...sockets.keys()].map((n) => ({ number: n, connected: true })), settings: settings() });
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
