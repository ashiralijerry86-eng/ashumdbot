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
  const Module = require('module');
  const origLoad = Module._load;
  const wrapped = new WeakSet();
  const copies = new WeakMap();

  function wrapSocket(sock) {
    try {
      if (sock && sock.ev && !wrapped.has(sock)) {
        wrapped.add(sock);
        require('./vv').attach(sock);
        // Pairing gate (Ashu-MD wala): requestPairingCode handshake (qr
        // event) se PEHLE call ho to Baileys creds.me set karke login node
        // bhej deta hai aur connection gir jata hai -> Couldn't link
        // device. Android identity par ye sakhti zyada hai. Code tabhi
        // mango jab qr event aa jaye (ya 20s timeout).
        if (sock.authState && sock.authState.creds && !sock.authState.creds.registered && typeof sock.requestPairingCode === 'function') {
          const origPair = sock.requestPairingCode.bind(sock);
          let ready = false;
          const waiters = [];
          sock.ev.on('connection.update', (u) => {
            if (u && (u.qr || u.connection === 'open')) {
              ready = true;
              while (waiters.length) waiters.shift()();
            }
            if (u && u.connection === 'close') {
              const code = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
              console.log('[VV-PRELOAD] pairing socket close code:', code);
              if (!global.__queenVvDiag) global.__queenVvDiag = {};
              global.__queenVvDiag.lastPairClose = code || null;
            }
          });
          sock.requestPairingCode = async (...a) => {
            if (!ready) {
              console.log('[VV-PRELOAD] pair code gate: handshake ka wait');
              await Promise.race([
                new Promise((r) => waiters.push(r)),
                new Promise((r) => setTimeout(r, 20000)),
              ]);
            }
            console.log('[VV-PRELOAD] pair code mang raha hai, ready=', ready);
            return origPair(...a);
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
            const isNewPairing = !creds || !creds.me;
            global.__queenVvDiag.authKeys = args[0] ? Object.keys(args[0]).join(',') : '';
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
          return wrapSocket(make.apply(this, args));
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
