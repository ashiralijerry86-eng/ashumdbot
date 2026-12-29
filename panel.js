// QUEEN-MD Panel + proxy. Bot (index.js) alag port par chalta hai,
// panel public port par: /panel, /api/panel, baqi sab bot ko proxy.
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

const PORT = process.env.PORT || 5000;
const BOT_PORT = 3001;
const startedAt = Date.now();
let child = null, childAlive = false, restarts = 0;
const logs = [];

function maskDigits(s) {
  return String(s).replace(/\d{7,}/g, (m) => m.slice(0, 4) + '***' + m.slice(-2));
}
function startBot() {
  // vv-preload: Ashu-MD main.js ki tarah view-once cache listener socket
  // bante hi (index ke handler se pehle) lag jata hai — .vv/.vv2/.antivv.
  child = spawn(process.execPath, ['--expose-gc', '--require', './lib/vv-preload.js', 'index.js'], {
    env: { ...process.env, PORT: String(BOT_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  childAlive = true;
  const onData = (d) => {
    for (const line of String(d).split('\n')) {
      if (!line.trim()) continue;
      process.stdout.write(line + '\n');
      logs.push(maskDigits(line).slice(0, 300));
      if (logs.length > 120) logs.shift();
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code) => {
    childAlive = false; restarts++;
    logs.push('[panel] bot band ho gaya (code ' + code + '), dobara start...');
    setTimeout(startBot, 3000);
  });
}
startBot();

let cache = { at: 0, data: null };
async function panelData(full) {
  if (Date.now() - cache.at < 15000 && cache.data && cache.data._full === full) return cache.data;
  const out = {
    bot: 'QUEEN-MD', online: childAlive, restarts,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    pairedCount: null, numbers: [], sessions: null, _full: full,
  };
  try {
    const config = require('./config.js');
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(config.MONGODB_URL, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    const db = client.db(config.DB_NAME || 'queen');
    const cols = config.COLLECTIONS || {};
    try {
      const docs = await db.collection(cols.NUMBERS || 'active_numbers')
        .find({}, { projection: { _id: 1, number: 1, phone: 1, jid: 1, status: 1 } }).limit(200).toArray();
      out.numbers = docs.map((d) => {
        const raw = String(d.number || d.phone || d.jid || d._id || '').replace(/[^0-9]/g, '');
        return { number: full ? raw : maskDigits(raw), status: d.status || 'paired' };
      }).filter((n) => n.number);
      out.pairedCount = out.numbers.length;
    } catch (e) { /* numbers collection na mile to count null rahega */ }
    try { out.sessions = await db.collection(cols.SESSIONS || 'whatsapp_sessions').countDocuments(); } catch (e) {}
    await client.close();
  } catch (e) { out.dbError = 'database se data nahi mila'; }
  cache = { at: Date.now(), data: out };
  return out;
}

const PAGE = `<!doctype html><html lang="ur"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>QUEEN-MD Panel</title>
<style>*{box-sizing:border-box}body{margin:0;background:#000;color:#f5d67b;font-family:Arial;padding:18px}
h1{text-align:center} .card{background:#141414;border:1px solid #b98b22;border-radius:16px;padding:16px;margin:14px auto;max-width:560px}
.big{font-size:34px;font-weight:800}.row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #333}
button{background:linear-gradient(180deg,#f7dc8a,#b98b22);border:0;border-radius:24px;padding:12px 22px;font-weight:700}
input{padding:11px;border-radius:12px;border:1px solid #b98b22;background:#111;color:#fff;width:65%}
pre{white-space:pre-wrap;font-size:12px;color:#ddd;max-height:300px;overflow:auto}</style></head><body>
<h1>👑 QUEEN-MD Panel</h1>
<div class="card"><div class="big" id="status">Check ho raha...</div>
<div class="row"><span>Pair numbers</span><b id="count">-</b></div>
<div class="row"><span>Uptime</span><b id="up">-</b></div>
<div class="row"><span>Restart</span><b id="rs">-</b></div></div>
<div class="card"><h3>📱 Pair Numbers</h3><div id="nums">-</div></div>
<div class="card"><h3>🔑 Poora number + logs</h3>
<input id="tok" type="password" placeholder="Panel token"> <button onclick="load()">Dekho</button>
<pre id="logs"></pre></div>
<script>
function fmt(s){var h=Math.floor(s/3600),m=Math.floor(s%3600/60);return h+' ghante '+m+' minute'}
async function load(){
 var t=document.getElementById('tok').value;
 var r=await fetch('/api/panel'+(t?'?token='+encodeURIComponent(t):''));
 var d=await r.json();
 document.getElementById('status').textContent=d.online?'🟢 Bot Online':'🔴 Bot Offline';
 document.getElementById('count').textContent=d.pairedCount==null?'-':d.pairedCount;
 document.getElementById('up').textContent=fmt(d.uptimeSec);
 document.getElementById('rs').textContent=d.restarts;
 document.getElementById('nums').innerHTML=d.numbers.length?d.numbers.map(function(n){return '<div class="row"><span>'+n.number+'</span><span>'+n.status+'</span></div>'}).join(''):'Koi number nahi mila';
 document.getElementById('logs').textContent=d.logs?d.logs.join('\\n'):(t?'Token ghalat hai':'');
}
load();setInterval(load,20000);
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/panel') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }
  if (url.pathname === '/api/panel') {
    const token = (process.env.PANEL_TOKEN || '').trim();
    const full = !!token && (url.searchParams.get('token') || '').trim() === token;
    const data = await panelData(full);
    const { _full, ...pub } = data;
    try { pub.vv = JSON.parse(require('fs').readFileSync(require('path').join(process.cwd(),'store','vv-diag.json'),'utf8')); } catch (_) { pub.vv = null; }
    pub.vvLogs = logs.filter(l => /VV|ANTIVV/.test(l)).slice(-10);
    pub.tokenSet = !!token; pub.tokenLen = token.length; if (full) pub.logs = logs.slice(-60);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify(pub));
  }
  // Baqi sab bot ko proxy (pair page, /api/code waghera)
  const proxyReq = http.request(
    { host: '127.0.0.1', port: BOT_PORT, path: req.url, method: req.method, headers: req.headers },
    (proxyRes) => { res.writeHead(proxyRes.statusCode, proxyRes.headers); proxyRes.pipe(res); }
  );
  proxyReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end('Bot start ho raha hai, thodi dair baad try karo');
  });
  req.pipe(proxyReq);
});
server.on('upgrade', (req, socket, head) => {
  const target = net.connect(BOT_PORT, '127.0.0.1', () => {
    target.write(req.method + ' ' + req.url + ' HTTP/1.1\r\n' +
      Object.entries(req.headers).map(([k, v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n');
    if (head && head.length) target.write(head);
    target.pipe(socket); socket.pipe(target);
  });
  target.on('error', () => socket.destroy());
});
server.listen(PORT, () => console.log('[panel] QUEEN-MD panel port ' + PORT + ' par chal raha hai, bot port ' + BOT_PORT));
