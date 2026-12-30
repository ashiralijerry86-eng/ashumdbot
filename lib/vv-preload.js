// lib/vv-preload.js — panel.js bot ko `node --require ./lib/vv-preload.js
// index.js` se start karta hai. Socket bante hi (index ke messages.upsert
// handler se PEHLE) view-once cache listener lag jata hai.
//
// ASAL BUG (18:36 counters att:1 seen:0 se pakra): Baileys ESM hai,
// require() se mile namespace par `mod.default = patched` chup-chaap
// fail ho jata hai (assign ok lagta hai, asar nahi hota). Purana hook
// kabhi laga hi nahi — listener sirf .vv command par lagta tha, photo
// pehle guzar chuki hoti thi. Fix: patched COPY wapas do.
try {
  // Session guard: session files Mongo backup/restore + band hone ka
  // code log. Deploy par local files udne se number logout na ho.
  try { require('./session-guard').start(); } catch (e) { console.warn('[SESSION-GUARD] start fail:', e && e.message); }
  // Ashu-MD patch-baileys (pair-hello-android + pair-ua-android):
  // stock Baileys Android hello 'Android (Chrome)' bhejta hai, WhatsApp
  // 400 bad-request deta hai (diag: qr-ready, lastPairErr bad-request).
  // Baileys load hone se pehle node_modules patch karo, idempotent.
  try {
    const fs = require('fs');
    const path = require('path');
    const roots = ['@whiskeysockets/baileys', 'baileys'].map((n) => path.join(process.cwd(), 'node_modules', n));
    let patched = 0;
    for (const root of roots) {
      const f1 = path.join(root, 'lib/Utils/companion-reg-client-utils.js');
      if (fs.existsSync(f1)) {
        let s = fs.readFileSync(f1, 'utf8');
        const from = "        return { id: getCompanionPlatformId(browser), display: `${browserName} (${os})` };";
        if (s.includes(from)) {
          s = s.replace(from, "        return { id: (BROWSER_TO_COMPANION_WEB_CLIENT[os] || 1).toString(), display: `${BROWSER_TO_COMPANION_WEB_CLIENT[os] ? os : 'Chrome'} (Android)` }; /* queen-patch:pair-hello-android */");
          fs.writeFileSync(f1, s);
          patched++;
        } else if (s.includes('queen-patch:pair-hello-android')) patched++;
      }
      const f2 = path.join(root, 'lib/Utils/validate-connection.js');
      if (fs.existsSync(f2)) {
        let s = fs.readFileSync(f2, 'utf8');
        if (s.includes("        device: 'Desktop',")) {
          s = s.replace("        device: 'Desktop',", "        device: config.browser[1].toLocaleLowerCase().includes('android') ? 'Android' : 'Desktop', /* queen-patch:pair-ua-android */");
          fs.writeFileSync(f2, s);
          patched++;
        } else if (s.includes('queen-patch:pair-ua-android')) patched++;
      }
    }
    if (!global.__queenVvDiag) global.__queenVvDiag = {};
    global.__queenVvDiag.helloPatched = patched;
    console.log('[VV-PRELOAD] pair hello patch files:', patched);
  } catch (e) { console.warn('[VV-PRELOAD] hello patch fail:', e && e.message); }
  const Module = require('module');
  const origLoad = Module._load;
  const wrapped = new WeakSet();
  const copies = new WeakMap();

  function wrapSocket(sock) {
    try {
      if (sock && sock.ev && !wrapped.has(sock)) {
        wrapped.add(sock);
        require('./vv').attach(sock);
        try { require('./session-guard').watch(sock); } catch (_) {}
        try { const pb = require('./panel-bridge'); pb.start(); pb.register(sock); } catch (_) {}
        // Pairing gate (Ashu-MD wala): requestPairingCode handshake (qr
        // event) se PEHLE call ho to Baileys creds.me set karke login node
        // bhej deta hai aur connection gir jata hai -> Couldn't link
        // device. Android identity par ye sakhti zyada hai. Code tabhi
        // mango jab qr event aa jaye (ya 20s timeout).
        if (sock.authState && sock.authState.creds && !sock.authState.creds.registered && typeof sock.requestPairingCode === 'function') {
          const origPair = sock.requestPairingCode.bind(sock);
          let ready = false;
          let closed = false;
          const waiters = [];
          const diag = () => { if (!global.__queenVvDiag) global.__queenVvDiag = {}; return global.__queenVvDiag; };
          sock.ev.on('connection.update', (u) => {
            if (u && (u.qr || u.connection === 'open')) {
              ready = true;
              diag().pairStage = 'qr-ready';
              while (waiters.length) waiters.shift()();
            }
            if (u && u.connection === 'close') {
              closed = true;
              const code = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
              console.log('[VV-PRELOAD] pairing socket close code:', code);
              diag().lastPairClose = code || null;
              diag().pairStage = 'closed-' + (code || '?');
              while (waiters.length) waiters.shift()();
            }
          });
          sock.requestPairingCode = async (...a) => {
            const t0 = Date.now();
            diag().pairStage = 'gate-wait';
            if (!ready && !closed) {
              // Gate max 10s: index ka pair API is se pehle haar maan
              // leta tha (21:57 code nahi aaya, API ~3s mein fail).
              // qr aate hi foran release, close par bhi release.
              await Promise.race([
                new Promise((r) => waiters.push(r)),
                new Promise((r) => setTimeout(r, 10000)),
              ]);
            }
            diag().pairGateMs = Date.now() - t0;
            diag().pairReady = ready;
            if (closed && !ready) {
              diag().pairStage = 'closed-before-qr';
              throw new Error('Pairing socket band ho gaya, dobara code lo');
            }
            // qr ke foran baad code mangne par WA kabhi mana karta hai:
            // chhota settle, phir ek retry.
            if (ready) await new Promise((r) => setTimeout(r, 800));
            let lastErr;
            for (let i = 0; i < 2; i++) {
              try {
                diag().pairStage = 'requesting-' + (i + 1);
                // Custom/fixed pairing code (index bhejta ho to) Android
                // identity par WA bad-request deta hai (diag se pakra:
                // qr-ready, lastPairErr bad-request). Sirf number bhejo,
                // code WhatsApp khud banaye (Ashu-MD wala usool).
                const num = String(a[0] || '').replace(/\D/g, '');
                diag().pairArgLen = num.length;
                const code = await origPair(num);
                diag().pairStage = 'code-issued';
                diag().lastPairErr = '';
                return code;
              } catch (e) {
                lastErr = e;
                diag().lastPairErr = String((e && e.message) || e).slice(0, 160);
                diag().pairStage = 'request-fail-' + (i + 1);
                console.warn('[VV-PRELOAD] pair code fail:', diag().lastPairErr);
                if (closed) break;
                await new Promise((r) => setTimeout(r, 1500));
              }
            }
            throw lastErr;
          };
        }
      }
    } catch (e) { console.warn('[VV-PRELOAD] attach fail:', e && e.message); }
    return sock;
  }

  Module._load = function (request, parent, isMain) {
    const mod = origLoad.apply(this, arguments);
    try {
      const isBaileys = request === '@whiskeysockets/baileys' || request === 'baileys';
      if (isBaileys && mod && (typeof mod.default === 'function' || typeof mod.makeWASocket === 'function')) {
        if (copies.has(mod)) return copies.get(mod);
        const make = mod.default || mod.makeWASocket;
        const patched = function (...args) {
          try {
            const b = args[0] && args[0].browser;
            console.log('[VV-PRELOAD] browser identity:', JSON.stringify(b || null));
            if (!global.__queenVvDiag) global.__queenVvDiag = { seen: 0, vvSeen: 0, dlOk: 0, dlFail: 0, attached: 0, lastErr: '' };
            global.__queenVvDiag.browser = b || null;
            // WEB identity (Windows/Chrome) par WhatsApp view-once media
            // companion ko deta hi nahi — vv cache khaali rehta hai.
            // Naye pairing (creds.me nahi) par Android identity force karo
            // (Ashu-MD wali). Purane paired sessions ko NAHI chherna:
            // identity badalne se wo logout ho sakte hain, unhein view-once
            // ke liye dobara pair karna hoga.
            const creds = args[0] && args[0].auth && args[0].auth.creds;
            const isNewPairing = !creds || !creds.registered;
            // Aadhi pairing (purani koshish ka creds.me/pairingCode) reh
            // jaye to companion_hello bad-request deta hai. Unregistered
            // creds saaf karo (Ashu-MD pair-state wala usool).
            if (creds && !creds.registered && (creds.me || creds.pairingCode)) {
              global.__queenVvDiag.halfCredsCleared = (global.__queenVvDiag.halfCredsCleared || 0) + 1;
              delete creds.me;
              delete creds.pairingCode;
            }
            global.__queenVvDiag.authKeys = args[0] ? Object.keys(args[0]).join(',') : '';
            // Per-socket identity diag: panel ka akela `browser` field
            // aakhri bane socket ka hota hai (aksar purana Windows
            // session) — us se kisi ek number ki identity pata nahi
            // chalti. Har socket ka masked number + registered +
            // forced record karo. Android par pair hue number alag
            // file mein mehfooz, restart ke baad bhi rahein.
            try {
              const fs2 = require('fs'); const path2 = require('path');
              const mask = (n) => { const s = String(n || '').replace(/[^0-9]/g, ''); return s.length > 6 ? s.slice(0, 4) + '***' + s.slice(-2) : (s || '?'); };
              const d = global.__queenVvDiag;
              if (!Array.isArray(d.sockLog)) d.sockLog = [];
              const meId = creds && creds.me && creds.me.id;
              d.sockLog.push({ num: mask(meId), reg: !!(creds && creds.registered), forced: !!isNewPairing, browser: Array.isArray(b) ? b.join('/') : String(b || '') });
              if (d.sockLog.length > 40) d.sockLog = d.sockLog.slice(-40);
              const apFile = path2.join(process.cwd(), 'store', 'android-paired.json');
              if (!Array.isArray(d.androidPaired)) {
                try { d.androidPaired = JSON.parse(fs2.readFileSync(apFile, 'utf8')); } catch (_) { d.androidPaired = []; }
              }
              if (isNewPairing) global.__queenPendingAndroid = (global.__queenPendingAndroid || 0) + 1;
            } catch (_) {}
            if (args[0] && !isNewPairing) {
              // Ashu hukum 29-12: Windows khatam, Android chalao. Login
              // node ka platform har connect par browser se banta hai
              // (validate-connection getUserAgent), is liye purane
              // registered sessions par bhi Android force karo warna
              // WhatsApp view-once companion ko deta hi nahi (vv:0).
              args[0] = { ...args[0], browser: ['Chrome', 'Android', ''] };
              global.__queenVvDiag.browserForced = (global.__queenVvDiag.browserForced || 0) + 1;
              console.log('[VV-PRELOAD] registered session par Android identity force');
            }
            if (isNewPairing && args[0]) {
              // Ashu-MD pairing config: Android identity ke saath init
              // queries band (companion_hello se pehle queries pairing
              // bigaar deti hain -> Couldn't link device), markOnline
              // band, aur WA version pin.
              args[0] = { ...args[0], browser: ['Chrome', 'Android', ''], fireInitQueries: false, markOnlineOnConnect: false, syncFullHistory: false, version: [2, 3000, 1060042243] };
              global.__queenVvDiag.browserForced = (global.__queenVvDiag.browserForced || 0) + 1;
              console.log('[VV-PRELOAD] naye pairing par Android identity laga di');
            }
          } catch (e) { console.warn('[VV-PRELOAD] browser capture fail:', e && e.message); }
          const sock = make.apply(this, args);
          try {
            const creds2 = args[0] && args[0].auth && args[0].auth.creds;
            if (!creds2 || !creds2.registered) {
              sock.ev.on('connection.update', (u) => {
                if (u && u.connection === 'open' && sock.user && sock.user.id) {
                  const fs2 = require('fs'); const path2 = require('path');
                  const s = String(sock.user.id).replace(/[^0-9]/g, '');
                  const masked = s.length > 6 ? s.slice(0, 4) + '***' + s.slice(-2) : s;
                  if (!global.__queenVvDiag) global.__queenVvDiag = {};
                  const d = global.__queenVvDiag;
                  if (!Array.isArray(d.androidPaired)) d.androidPaired = [];
                  if (!d.androidPaired.includes(masked)) {
                    d.androidPaired.push(masked);
                    try { fs2.mkdirSync(path2.join(process.cwd(), 'store'), { recursive: true }); fs2.writeFileSync(path2.join(process.cwd(), 'store', 'android-paired.json'), JSON.stringify(d.androidPaired)); } catch (_) {}
                  }
                  console.log('[VV-PRELOAD] Android identity par pair/open:', masked);
                }
              });
            }
          } catch (_) {}
          return wrapSocket(sock);
        };
        const copy = {};
        for (const k of Object.keys(mod)) {
          try { copy[k] = mod[k]; } catch (_) {}
        }
        copy.default = patched;
        copy.makeWASocket = patched;
        copies.set(mod, copy);
        console.log('[VV-PRELOAD] baileys socket hook laga diya (patched copy)');
        return copy;
      }
    } catch (e) { console.warn('[VV-PRELOAD] hook fail:', e && e.message); }
    return mod;
  };
} catch (e) {
  console.warn('[VV-PRELOAD] fail:', e && e.message);
}
