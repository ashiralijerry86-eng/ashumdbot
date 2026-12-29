// lib/vv-preload.js — panel.js bot ko `node --require ./lib/vv-preload.js
// index.js` se start karta hai. Ye Ashu-MD ke main.js wale attach point
// ki copy hai: socket bante hi (index ke messages.upsert handler se
// PEHLE) view-once cache listener lag jata hai, taake index wrapper
// utaare us se pehle asli view-once media cache mein save ho jaye.
try {
  const Module = require('module');
  const origLoad = Module._load;
  const wrapped = new WeakSet();

  function wrapSocket(sock) {
    try {
      if (sock && sock.ev && !wrapped.has(sock)) {
        wrapped.add(sock);
        require('./vv').attach(sock);
      }
    } catch (e) { console.warn('[VV-PRELOAD] attach fail:', e && e.message); }
    return sock;
  }

  Module._load = function (request, parent, isMain) {
    const mod = origLoad.apply(this, arguments);
    try {
      if ((request === '@whiskeysockets/baileys' || request === 'baileys') && mod && !mod.__queenVvWrapped) {
        const make = mod.default || mod.makeWASocket;
        if (typeof make === 'function') {
          const patched = function (...args) { return wrapSocket(make.apply(this, args)); };
          try { mod.default = patched; } catch (_) {}
          try { mod.makeWASocket = patched; } catch (_) {}
          mod.__queenVvWrapped = true;
          console.log('[VV-PRELOAD] baileys socket hook laga diya');
        }
      }
    } catch (e) { console.warn('[VV-PRELOAD] hook fail:', e && e.message); }
    return mod;
  };
} catch (e) {
  console.warn('[VV-PRELOAD] fail:', e && e.message);
}
