// QUEEN-MD Panel + proxy. Bot (index.js) alag port par chalta hai,
// panel public port par: /panel, /api/panel, baqi sab bot ko proxy.
// Connected numbers live bridge (127.0.0.1:3002) se aate hain.
// Message/Block/Remove aur channel/group link save sirf PANEL_TOKEN se.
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
      if (logs.length > 200) logs.shift();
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

function bridge(pathname, body) {
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(
      { host: '127.0.0.1', port: 3002, path: pathname, method: body ? 'POST' : 'GET',
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        timeout: 15000 },
      (res) => { let d = ''; res.on('data', (c) => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (_) { resolve(null); } }); }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    if (data) req.write(data);
    req.end();
  });
}

async function removeFromDb(number) {
  try {
    const config = require('./config.js');
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(config.MONGODB_URL, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    const db = client.db(config.DB_NAME || 'queen');
    const cols = config.COLLECTIONS || {};
    await db.collection(cols.NUMBERS || 'active_numbers').deleteMany({
      $or: [{ number }, { phone: number }, { jid: number + '@s.whatsapp.net' }, { _id: number }],
    });
    await client.close();
  } catch (_) {}
}

async function panelData(full) {
  const out = {
    bot: 'QUEEN-MD', online: childAlive, restarts,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    pairedCount: null, numbers: [], settings: { channelLink: '', groupLink: '' },
  };
  const state = await bridge('/state');
  if (state && Array.isArray(state.numbers)) {
    out.numbers = state.numbers.map((n) => ({
      number: full ? n.number : maskDigits(n.number), connected: true, kind: n.kind || null, len: n.len || null,
    }));
    out.pairedCount = out.numbers.length;
    if (state.settings) out.settings = state.settings;
  }
  return out;
}

const PAGE = `<!doctype html><html lang="ur"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>QUEEN-MD Panel</title>
<style>*{box-sizing:border-box}body{margin:0;background:#000;color:#f5d67b;font-family:Arial;padding:18px}
h1{text-align:center;margin:6px 0 2px}.sub{text-align:center;color:#c9a84c;margin-bottom:14px}
.card{background:linear-gradient(180deg,#1a1a1a,#101010);border:1px solid #b98b22;border-radius:18px;padding:16px;margin:14px auto;max-width:620px;box-shadow:0 4px 24px rgba(185,139,34,.15)}
.big{font-size:32px;font-weight:800;text-align:center}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid #333;flex-wrap:wrap}
button{background:linear-gradient(180deg,#f7dc8a,#b98b22);border:0;border-radius:24px;padding:10px 18px;font-weight:700;cursor:pointer;color:#000}
button.small{padding:7px 13px;font-size:13px}button.red{background:linear-gradient(180deg,#ff9a9a,#c0392b);color:#fff}
input{padding:11px;border-radius:12px;border:1px solid #b98b22;background:#111;color:#fff;width:100%;margin:6px 0}
pre{white-space:pre-wrap;font-size:12px;color:#ddd;max-height:320px;overflow:auto}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#2ecc71;margin-right:8px}
.msg{text-align:center;min-height:20px;color:#ffe9a8}</style></head><body>
<h1>👑 QUEEN-MD Panel</h1><div class="sub">POWERED BY ASHU</div>
<div class="card"><div class="big" id="status">Check ho raha...</div>
<div class="row"><span>Connected numbers</span><b id="count">-</b></div>
<div class="row"><span>Uptime</span><b id="up">-</b></div>
<div class="row"><span>Restart</span><b id="rs">-</b></div></div>
<div class="card"><h3>🔑 Panel Token</h3>
<input id="tok" type="password" placeholder="Panel token likhein">
<button onclick="load()">Dekho</button> <button class="small red" onclick="forgetTok()">Token bhool jao / Logout</button><div class="msg" id="tokmsg"></div></div>
<div class="card"><h3>📱 Connected Numbers</h3><div id="nums">-</div></div>
<div class="card"><h3>📢 Channel Link</h3>
<input id="chlink" placeholder="https://whatsapp.com/channel/...">
<button onclick="saveLinks()">Channel Link Save Karo</button>
<p style="color:#c9a84c;font-size:13px">Jo number pair karega, wo khud is channel ko follow kar lega.</p></div>
<div class="card"><h3>👥 Group Link</h3>
<input id="grlink" placeholder="https://chat.whatsapp.com/...">
<button onclick="saveLinks()">Group Link Save Karo</button>
<p style="color:#c9a84c;font-size:13px">Jo number pair karega, wo khud is group mein join ho jayega.</p></div>
<div class="card"><h3>📜 Logs</h3><pre id="logs">Token likh kar Dekho dabayein</pre></div>
<script>
function fmt(s){var h=Math.floor(s/3600),m=Math.floor(s%3600/60);return h+' ghante '+m+' minute'}
function tok(){return document.getElementById('tok').value.trim()}
// Token isi phone browser mein yaad rakho, taake bar bar na likhna pare.
// Sirf sahi token save hota hai (load() mein check ke baad).
var TOK_KEY='queenPanelToken';
function saveTok(t){try{localStorage.setItem(TOK_KEY,t)}catch(e){}}
function clearTok(){try{localStorage.removeItem(TOK_KEY)}catch(e){}}
function savedTok(){try{return localStorage.getItem(TOK_KEY)||''}catch(e){return ''}}
async function forgetTok(){
 clearTok();
 document.getElementById('tok').value='';
 await load();
 document.getElementById('tokmsg').textContent='Token bhool gaya. Dobara dekhne ke liye token likh kar Dekho dabayein.';
}
async function act(body){
 if(!tok()){alert('Pehle panel token likhein');return null}
 var r=await fetch('/api/panel/action',{method:'POST',headers:{'Content-Type':'application/json','x-panel-token':tok()},body:JSON.stringify(body)});
 var d=await r.json();
 if(!d.ok){if(d.error&&d.error.indexOf('Token ghalat')>=0)clearTok();alert(d.error||'Nahi hua')}
 return d;
}
async function msgNum(n){var t=prompt(n+' ko message likhein');if(t){var d=await act({type:'message',number:n,text:t});if(d&&d.ok)alert('Message WhatsApp par chala gaya')}}
async function blockNum(n){if(confirm(n+' ko block kar dein?')){var d=await act({type:'block',number:n});if(d&&d.ok)alert('Block ho gaya')}}
async function removeNum(n){if(confirm(n+' ka bot remove kar dein?')){var d=await act({type:'remove',number:n});if(d&&d.ok){alert('Remove ho gaya');load()}}}
async function saveLinks(){
 var d=await act({type:'settings',channelLink:document.getElementById('chlink').value.trim(),groupLink:document.getElementById('grlink').value.trim()});
 if(d&&d.ok)alert('Link save ho gaya');
}
async function load(){
 var t=tok();
 var r=await fetch('/api/panel'+(t?'?token='+encodeURIComponent(t):''));
 var d=await r.json();
 document.getElementById('status').textContent=d.online?'🟢 Bot Online':'🔴 Bot Offline';
 document.getElementById('count').textContent=d.pairedCount==null?'-':d.pairedCount;
 document.getElementById('up').textContent=fmt(d.uptimeSec);
 document.getElementById('rs').textContent=d.restarts;
 if(t&&d.full)saveTok(t); // sahi token yaad kar lo
 if(t&&!d.full)clearTok(); // ghalat token save nahi, purana bhi hata do
 document.getElementById('tokmsg').textContent=t?(d.full?'✅ Token theek hai — yaad kar liya, agli dafa khud lag jayega':'❌ Token ghalat hai, ya Railway mein PANEL_TOKEN set nahi hai'):'';
 if(d.settings){
   if(document.activeElement.id!=='chlink')document.getElementById('chlink').value=d.settings.channelLink||'';
   if(document.activeElement.id!=='grlink')document.getElementById('grlink').value=d.settings.groupLink||'';
 }
 document.getElementById('nums').innerHTML=d.numbers.length?d.numbers.map(function(n){
   var btns=d.full?'<span><button class="small" onclick="msgNum(\\''+n.number+'\\')">💬 Message</button> <button class="small" onclick="blockNum(\\''+n.number+'\\')">🚫 Block</button> <button class="small red" onclick="removeNum(\\''+n.number+'\\')">🗑 Remove</button></span>':'<span>🟢 Connected</span>';
   return '<div class="row"><span><span class="dot"></span>'+n.number+'</span>'+btns+'</div>';
 }).join(''):'Abhi koi number connected nahi hai';
 document.getElementById('logs').textContent=d.logs?d.logs.join('\\n'):'Token likh kar Dekho dabayein';
}
// Panel khulte hi yaad kiya token khud laga do, phir load karo
(function(){var s=savedTok();if(s)document.getElementById('tok').value=s})();
load();setInterval(load,20000);
</script></body></html>`;

// Railway mein variable naam ke aakhir mein chhupa newline/space aa jaye
// (masalan "PANEL_TOKEN\n") to bhi token mil jaye, is liye naam trim
// karke match karte hain.
function panelToken() {
  for (const k of Object.keys(process.env)) {
    if (k.trim() === 'PANEL_TOKEN') return (process.env[k] || '').trim();
  }
  return '';
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const token = panelToken();
  if (url.pathname === '/panel') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }
  if (url.pathname === '/api/panel/action' && req.method === 'POST') {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 20000) req.destroy(); });
    req.on('end', async () => {
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (!token) return send(403, { ok: false, error: 'Railway mein PANEL_TOKEN set nahi hai. Pehle wo set karein, phir ye button chalenge.' });
      if ((req.headers['x-panel-token'] || '').trim() !== token) return send(403, { ok: false, error: 'Token ghalat hai' });
      let body = {};
      try { body = JSON.parse(data || '{}'); } catch (_) {}
      const result = await bridge('/action', body);
      if (!result) return send(502, { ok: false, error: 'Bot abhi start ho raha hai, thodi dair baad try karein' });
      if (result.ok && body.type === 'remove') await removeFromDb(String(body.number || '').replace(/[^0-9]/g, ''));
      send(200, result);
    });
    return;
  }
  if (url.pathname === '/api/panel') {
    const full = !!token && (url.searchParams.get('token') || '').trim() === token;
    const pub = await panelData(full);
    pub.full = full;
    try { pub.vv = JSON.parse(require('fs').readFileSync(require('path').join(process.cwd(), 'store', 'vv-diag.json'), 'utf8')); } catch (_) { pub.vv = null; }
    pub.vvLogs = logs.filter((l) => /VV|ANTIVV/.test(l)).slice(-10);
    pub.tokenSet = !!token; pub.tokenLen = token.length;
    // Sirf env var ke NAAM (value kabhi nahi): token Railway se container
    // tak pohncha ya nahi, is ka saboot.
    pub.envDiag = {
      hasPanelTokenKey: Object.prototype.hasOwnProperty.call(process.env, 'PANEL_TOKEN'),
      panelLikeKeys: Object.keys(process.env).filter((k) => /PANEL|TOKEN/i.test(k)),
      railwayService: process.env.RAILWAY_SERVICE_NAME || null,
      railwayEnv: process.env.RAILWAY_ENVIRONMENT_NAME || null,
    };
    if (full) pub.logs = logs.slice(-80);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify(pub));
  }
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
