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
      logs.push({ t: Date.now(), line: maskDigits(line).slice(0, 300) });
      if (logs.length > 300) logs.shift();
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code) => {
    childAlive = false; restarts++;
    logs.push({ t: Date.now(), line: '[panel] bot band ho gaya (code ' + code + '), dobara start...' });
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

let stateCache = null, stateCacheAt = 0;
async function bridgeState() {
  // Speed: bridge state 3 second cache (panel/pair site bar bar mangte hain)
  if (stateCache && Date.now() - stateCacheAt < 3000) return stateCache;
  const st = await bridge('/state');
  if (st) { stateCache = st; stateCacheAt = Date.now(); }
  return st;
}
async function panelData(full) {
  const out = {
    bot: 'QUEEN-MD', online: childAlive, restarts,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    pairedCount: null, numbers: [], settings: { channelLink: '', groupLink: '' },
  };
  const state = await bridgeState();
  if (state && Array.isArray(state.numbers)) {
    out.numbers = state.numbers.map((n) => ({
      number: full ? n.number : maskDigits(n.number), connected: true, kind: n.kind || null, len: n.len || null,
      since: full ? (n.since || null) : null,
    }));
    out.pairedCount = out.numbers.length;
    if (state.settings) out.settings = state.settings;
    if (full && state.owner) out.owner = state.owner;
  }
  return out;
}

// QUEEN-MD DP (pair site wali hi image) — tab icon + link preview ke liye.
const QUEEN_DP_B64 =
  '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' +
  'SM743inpXFar8HvGGjuSLXDp6mMewgh8FylWM6cdZhdsxEjzwHGxl+lTuaazdwykWs75kIV09n8M/F8os7fA9dHkMvIC49DOX4Ur' +
  'rvDviXhIS13DNXag/wD82nY59VQD61SRzlzg18GcJRYPSQiPzOnwT96Jw7Vajh+oJMZxY7ZNyR5Pn86YeJmmcNgjJNkeRd/o/Eay' +
  'XEoXHErUonn1/wDn41L7GnbcP1Vvi2jlEycoL25V2/ioWrHssymJGUiMgekh2fpmuX4XxQ4ff5432EJbJIXJXU2OIWb8CUAlmRI3' +
  'HDjGf+ms6EpEm3ciCE3pjy/6aTlGPJJYkvdcddmrPSzY3pQZLk93mdkw1VyW3GLh2znfPdf7UAbceUevNzBE+W9FmAsXeQZx5b1F' +
  'kzIyEFB6d63jcHdkYfh1ommQh7YlEzuOds5w1bw1MpkVgCCLjtgMfahaQja4flMzmA+YZc1kZ+4qpzKGewY2+dFBt2pQJxXKZ29M' +
  '/wDVWGntESHVI+8Z79f70CKzmKHNk39GnbbHAplicoD0M0C8ZEpme7v9MUvemi+riiTGN6e5+twfOh3wTYMj1zQDEOuM1kf1Ljvm' +
  'tTPeanbE3ejUoDNSTiGc1lHNtsVlB7Xp5k0GJHGwmdwprLnB8Gq/SSJ3IIJjdGrGKJk+dai/G8bHemtFY9tfMnux3aWjHJt1avOG' +
  '6ct2zbd3axW8Z7un9PbCJgxTRHHXtULccY23oq4KkdIW1MyMa57iV7A71da2aDvsFcxxG6y2Ez92kiVWkWV72juRcnx3xXHcfj+X' +
  '4pqYrzKk8+qGa7O3alb5mVzmJI8qYx1z0+VcN4nvkuNXoxGSRiLjG+/8YrVnjjLugQlKUVXGOmKna093V3oWLUea5dkQgP8AyXAP' +
  'oqfSl7EnouA2fWut/D7hc+IeIbF9jzWtI+1lk74SJ8V3+VZk2t8dLw/8NuG8MYy1dy/rbscKMiMB8sGF3q9jpdPo7LG3bhag/wC2' +
  '2AL6oGauricyvZc1R8Vu8xcVeWI4PN7FdNeMb9U2svyv3WEQiR68uwVVahlISOWS8oHX/PXt89rb2Xs48obplfNxl+lcB4x49bs6' +
  'PULqp6bh9iWNRftH9W7nYhb8mTtnr1xjekXar8TeJRb9rQai3ZtWGRqdfM/p2U25YjtOWc57RU6vXxjxHx+OtvXrHDW5GzNG9qLi' +
  't3VPRV6h5G3TODpXZeItNrrvDTX8Q0X5WwMbPDeGRcxjKWeWU8fqkbu+cb98tcL4g4ccK18dHKXPqIxJX/Sb1j8jp6BViUtwLgGq' +
  '8Q8W0vDNJHmv6q4WoruC9V8wBV7BX03w7wJoPC/h14XorIQW1C5N3ldlkWUnzcZ26Dtiue/9P3gM08p8f1NlbsYezsc0dzmzmR5L' +
  'ED5165xLSRNKbGHU4zjriK/zSrjNuVtaMifpM5zkO+a1wvTEdOGOs5PzZNXEbIAJ1zn7pQuHWCNnKbE5GP8A8muddIZs2CMTaham' +
  'zzGDrVhCHN6fKsnp8mQzUbkVFjSY2DBRZaWXQM1YRscvbetXYsWMYxzcntE9e6+h3qxKqLmlu3JFuzE9p3lLpE81otngUoLL2Zcl' +
  'IxKTuvp8PSrzS6EtiHvK5VP1PfPp5emKueH8PlfuEbUc46r+k+L1qs3X1y1jgepvXYwtWJym5wQlyrtjr/LROOfhLqPEGhLeslop' +
  'TesLtkuSPTmTZx3PrXpul0dvTQxExLGGWOtF5Mb7Z7ONwrUjlcvdR8/3vwV4pw7EdPqdfat2zljDSa+cIh3OXLj9ulF0v4P8cunu' +
  '63jFlmMSU+J4QcZ3wvl3r3zlz1X5f3qJD38mfPfzrWjbyLhn4M34H/vNfxS7MxicOM3op8SIZatrn4LaW88x4g4/ambicRvSR9Mp' +
  'tXpmPj9a2RMeVJEteZR/CfXaO63NH4o4tKfKBO9qZS5U74RGsvcN/EHhDy/neE8X0ics/wA3poxMeTKKLnplEr03BnON8dazBnPl' +
  'SwlfOXjPwF4e4uzt8U4RPwjxOQyt6i3m5orsvOQZAc9QHYO1eI+MPBfF/BmphDiFiDZu72dRYmTs3hzhhI27dHc7195avh2k1liV' +
  'i/Ytztp+mUSvNvFX4daOXC7/AA25pnV8Kukl0v8Autr/ALrT/tkbuM4Qx1qWLK+NScn3oyc9t9qs9DrL0Ity0kZQ3Y4Al6tOeM/C' +
  'Go8H8bu6KUy/ppBc02oiYL1vOCQdnZEdxGh8N4eRuWbjcgwuyYobqYcnwxj6NSq6DgviDT6+7aJxC/Fwx6kjG6fWp6qLbv3I9iTj' +
  'bqdq5PUaWXCOIe7JbZmUU2WK7/MzXW3W7O1buXAmYAnH/cY2dvOoArnlAADHyqUP/JsdNyouXsiHWiWsks9MxcPmmP70BrcsW5xy' +
  '5cRjv03X+af/AC6aOUsZYhJ+A7v3pC3Blei575+mavrXs21KGTLa6Z3cgtAjpbcblzCYhFznzyuKmRLUp5ebL1896npCPtJG+EMH' +
  'lQrkgcY7uc/FoISts7whgzloN9wzDzpwlzXIr2KVuPMyMbNAD9TvnrRgQw+fel7at3Chhc0ckZjl6O9BqeGT1rK3f2uPJjFZQez6' +
  'I94DoG/xyuPvVgYXGOu3wpDh7mUs7qL8s0/B94idXb4VLWpPhzQ2WczJkNvnV/p7eMbVX6GzyRDyN6tbewVm12k1B4lauO2awdqh' +
  'eTGKiqviV1IuGuZ1MmV3Hcau+KXexVFI5rknC4rUc8uNTcHTOz9MVwHGrfNxfVk1ZF5iSzjABg8vSvSdPw3VaoZWrZIyAsiIem7V' +
  'fo/w01XFeJX7/EH8rpWbJFJTuPlFHAern0rV9cZ1w3C+E63ivELeh0dhuX5uHf3YneUnoAbr22617L4U8PWfDukjp7cm7cnJuXbi' +
  'Y5pBgwdg3x55z3qy4XwPScF0c7eksQtDFzymWWDbK7tMwtMHCYI2w+pl/ekmmrUNTubd3K1Sa+EZ37dkOqzk/Dp/NXk49nz3qrlb' +
  '5r1249jB8P8AGqig4vP2OnlyyIymYirsZTKvbr8NnNeecL4NHxVxu3r7tucuHaD+tpLMo4jKUl5bkjzwSkDnAw7qvf8Aia1O9w3V' +
  'W7cRn7KZHJnLjOPtRPCvDrWn4ZeuW9yV9kL3AiH2CrB5z+JVmxwa5w3WakzZ01vU3/eMkryQIZ9XLh82vIfBvh3VeMvE7d1aygXH' +
  'Uau4nVzlPsh6B516x+PV5lotPajn2dm8Mk6MkdvXAZx5o9irn8HvBsdBwfh0LsQ1GrPzF9xlBcg+eDlPm1Ur1Hw7wWPDODWLUYEJ' +
  'chKQbYVEMHTBg+VD4vZDSafO2dTPb05GuohaOUhgirueTncqk4xa/wDa2XfBqZPTzi1KTrm5207eT8tj+aX0cWMbsDbF2X3w/wA1' +
  'YXbfRO4n+fagae1/7jURxuyJHzA/iuV67GrVvAOKMxExUoW8GxsdcdalcYWAZCq4jH/dJ8g8/V2KNQC6QtQJSFMmx1l6FF0mjlHM' +
  '7pm7Iw+UTOQPrv50TTaWXtPb3k58JGONrZ5Hm+b9KtuHcPlq3nfdtvV8/Q7tWTdZt11Dh/DZameIxYwP1S239D1rpNNpremtFu3D' +
  'ET6vxrLNmNqBCIEY9Mf51o4YH1rpMdOOV20GDFbax26VHOdq0yzfOD4tYby2rSq4j82o3bvscbbO3woC4+dbqFuZI2qWcZ9KDdZW' +
  'ouTetrjrQZjNCu2IXjlnERKKOayht4p+On4a/wCqeE9RxDQ2l1XDpupjEMsrb+sMeQZx6etfNWgk6O7GW/s7mJ2pdhEE9EznHrX3' +
  '1ft27sJW7kCcJDGUXoiJh9Gvirx94ZueEPFmu4LIzas6qV/T5/3WpBKKemHHxKxZpqXcUetlDWaWV8Oa9pbizghuGyfBEfjmnuH3' +
  'J29NPSMmUISJW5O6wQQfUcn0rmtPrGzxG6r/AEr0veF6Hr8811HCILo7xOLz2kiJubonx2zUUfA529fr0K3JMWYrhOZftW5553Ds' +
  '/wCfvWowJXYEl3Q+T1oD6bDcXO++KdtXBu8ztiCH0MUtPltXZFvYFB67NRZS2DvQPaW+W78ZKYQHNKTve2uL/wDch671D2c8Zlnp' +
  '5YrLVvkYCdRR+bQM2ffiOd9zet3bUYWeZd0f/ilsJ0UY71LVaj2tiJnCPlQLQlgVMZ3rfOzin0qMMcyScZNqy2MkAz1386A8IjAX' +
  'uZ61lQ5JIGHbasoPctJFjbyYxLqHWrDRWyVznDY2M1XaZlHTxl2QxjrvV1w+1y24nXBu+tZtdMJ9q20kTGU2p62G21KWtogU3a6V' +
  'l1nBPOltTPEKYTalNRvmpUqk4hmUgHrsHfL0pP8A0fiOouNvTWoGXeU5h26Yp+7chDiOktyM+0ugmM9Mtdhb4bp4/wBSAHNumOld' +
  'MJtxzqi8PcJ12jt3dLrbMLlm91lGQ4fM7mKPptRc4LxA4fr5c+lvq6e+74TrF8v+6vo2gPdXbz60DiPD7PFNJc09/ISwkg3g9pHl' +
  'h61005pXYFyGIpumXrn5/Cl4PtISkGCUkD0Nv4pPhkr1uM9DqkNRY2lj/dHtI9ED55p+zD+lHOy5fTq0WA3YkYqnQzVWxeW4h1yt' +
  'W2rP6WDKrVZqYluMnKZ6elCquzpjU3brIyBy469XL+xTeh4Xc0Nm9biDp7rzRy4YqAgeWApzw/pCen9ois5L8tj+KtLumYsosdsb' +
  'ZM0I8L/EXhrxHjvBdFdikL/EZX8YESFvOH0XB8M16b4Q4VLS72o89uyFu3nGQQcPnsnXyqj8bcJulzR8UsWG9c4ffbsoBllblFjP' +
  'B3TIgeTXbeErtjUaGN/TyjehOSkodt+iZ2TuY61IVd27aOU6fvsVR8ZimifKOqAz2GLXRsQg4xk+maoOK8tzR34kibb1EJIdQ6L9' +
  '2lJ1zt6PQ8tqDYiGtkd5W9t+qP8A3Td6OJA53Q81z6er+1ed+DPHdjxjx3i2g1Miyaa9P8rajzEyEUgskESUsI52XGMVznXW16I6' +
  'kZNrTxLl0d3Puw9V/ij6bSluTcuLdvJlnINjyDsfvSumlHT7QiRt9wNn16ud+i9QGuj4ZofaRL14YgZjF6y/6q62u9RHRcOlqGNy' +
  '6JaN+uF+VXduJCJAjHEdo4OlRwAZjHmNjBjajwhjd69a3JI45XdSjHBvuvWpVrvWOWtMtbveoTWSRPi4qcumDq1oiQFx16ualWNM' +
  'owDf1oF/EzC9a3PM5b4x5UNzF2ivlhyUB7AwMY2oknJg70C1zRkxm5x36UwHcpCtmwFBncbk/Zw7dXyqV+6WoMur0Dza1prTCOZf' +
  'qlu1UFiYMVusrKCMjLnuV4N/6nPDX9DhXia1a2sLpNRMNyK80M+meY+YV70elUXjLgFnxV4b4jwO/ghrbErcZIe7LCkviINSrH5/' +
  'zvt7UXbqEeecpYOhlXB6b123he9O/Y1Nh/4xmvngT9q4vV6O/wAP1ep0mpt+zv2LkrVyD/tlFRPqV2fhO1Jtam6bEdOGPNYyf3xW' +
  'asO248wGeu7671l6DCUDfLuPzQ/amLMYQjbiOUyPyY4+2ahqlYWpIKxXPz/7qKhBejlaKbIn16UAuC5TfpRRUwnfagOamULUoS94' +
  '6md0+dahdikcHQ+lBniMd8+vlQ4I5B3UAKBvmt4cyc+lK3fdmKOFreEReuay7Mkcqbm5UohkXOOjtRLEvewUFzRLBurQhocbVlR2' +
  'y/3rKK9q4X/XjacjGMByOzsG30rpNJHAbVS8H0/sLEIOVAM+lXdlwGKzXbHmj9uXSmbcqStz6ZaYjMKiweU9utKX7menVqc7ph3p' +
  'G/qOQXrs4+NFvD3BeFR4hfvX7lsxbT2c89Jd9vg1f28wiW5ZEMUDhGllpNDZEOeQTlnzf8KduEb4sU549Q7NdcfI82XQm4WZRJOz' +
  's0SSZN/XNDlajqbbbk4mdDz8l9K1YLjbbN4S7DpI6SPP/PKrWSXFLbCVvWQic1nJNNmUEcj8HD86LbFtxy78o48sgn71vWL+Uv5T' +
  'a3LPxDNZo0nprb1eU6/CoF9WpygvV3qm4nJjZ5RVVOvV7f561ea73QcdBaotRL2mqsxXJzCmPXP8FB0fCbBprULT/tgRfVxu/Vaf' +
  'uW1hjvS2neW5ADZFfjTs84zjODerBzXFdOr7gcwjnuUXScE0lu6X7ViNq7M5p+zWIvdQcfarGFgv6hWJgOrTsbUQDBtVGWInssKu' +
  'BN3NU2rhmzrrby4LXMAYlkVzt16H0q75SOMYwetVN+2urv2zCXdNME658vpn61KsunLa+LK0Mc53xnqeVcp4c8G8O8P6vU6zTWrV' +
  'q7qJc8m3FMyVd/mqBtn4V2Vy3mGA5lADfd/mn+HcIt2VuX7hG+AwhIzEfJ7L6dOlYkbtgfBeH2PblzWThCUTmjadlz1Xtt1weddL' +
  'aJJzMlDvgBO2ApT2d3UkG9p7U5jtLk2PVev8bU1ZJXFJz5gexgPQx1K3I522jWrbJ5n9JuUf1rUYgbVvPlViMrMvStdq1O4RBxnt' +
  'SjfzxigXbo5B39OtSlJwstj471ADqRx69VosaicossuTyrRNxuY26uwFT2NlDbz3aDcuRtjcYsiAqbOaBqzEIGMp5rnNE+BXP8P8' +
  'Sz1mtjpXTkCSgj0q41d809hk/qdomeq02Iq39Vj/AGWt182mjpS+itNqyEnK7r55pj0KQrdaejWZwb9q0ux6tKjZS90ZXo9MBn4b' +
  '5/ij/CoSN3GMo4fXtRY+Lvx18OnC/wAU+M27QFvVzhq47YBnEX7j9aB4bs+z0FxdmUcY8gE/v9a9D/8AUdwOMvHuj1pn/wBxoTmP' +
  'WMkPoJXC2iVi02YhliRltsIb1mtTiMX3Jyzj3FPjnGaXvzzG2D+mLHr2zU5LLTw3islzjbBnGPtWtPZL1yMT3nmBPRagHAds779f' +
  'OmOYyYelF1ekbVy5jKQmC4wO1LSGPXagjdl1y5z2qWmkSlFQ2T50OQS3d963Abcs9d8gedATmxeymBUPTesnnnkDnehs7k8ZMbr8' +
  '6lGKIvVd6lIwy7NGtXIxg22EZSXI9yokR7b5okbYI98NIra46bZ9Kyt3P6c+Uzisqj6B04Rx0p2CbYpLJEN3z3+32o1u6B13rDtJ' +
  'qHoyxijF0DFKW7g4y1uV0idaVRrl0BylVn5q3d4npNKy/wDNejBT/aL1fufOha3WlqDJdgfi1Y+HODN7S3NbfMXL0c2lN44cj8cj' +
  'SJXc3If0hgIxxg9KR4iT0j+bsZdzngeXnReC8R/1PQRnL3bsJclyPcT+5hpqduN2DCQ4lk6V1eb6UtzjrYR1Wll78TeK7Po0SOoR' +
  'jmODOJZ6xfT0qiuzv8B1rKItmT73knp61d6bXaXiNrNuQsjEjuVGgeLwPyV2QcuYSEPh/ah8KefR2nOfcN/lWr1yTC/or2GfKsZL' +
  '+qPn8ep8qFwGT+RsbuCAOe9BPikgjg77YqkiE9dbx2c/Srji0xuxPIz86qdCEtVOa9DB9asHSW5Ebo9sFO3N4OHrVZGWZmHoBTlm' +
  '7zx5XqVUoti0x3XZ7UcMbFaj+n5VKkSsQetU2o5bfGNPcVIkXIdAwiv1KuH49dq53i0pXcysyj7SzLlnDOFi4wnzKXhCfK2JpIRF' +
  'wpumXDE8/OrPS2biRuXQlcDEdsB6p3alpNNG1y3bhm8HVc4+B0/+aaLjGI9U2O9SL1hO5H3CcpL36B503ZiRjgOm1B09tlPmVzjq' +
  'uaa2iYKsStvkd/tWsAfDvWum+d2tc3ZelVEs7VGSBuetDlNdjNZHLtv86ixGVy27IzfLFYYxsJ8e1b5E7Vlw5YK+6Blz3qUCluud' +
  '12KQ4jxC1o4EEJzmYQctG1Golb08rjiJjMV61zdqFzX60eZWUts9qixZ8D0PPq3VNtiR3MnnVpekavWRtCctpz02XyooQ4fowTeM' +
  'cZ82h8NgyPaSHncuc0KsIDGILl71KtHlvtUmtRhCbiEmshvCPwrV/a01uAkAexVVLBQ57OcFENyoTzh65+FSjxX/ANRuhS1wXiUR' +
  'QlcsSwbGeWQv0a8V05KcWfOkRGTnrl6V9Kfjbw3/AFD8P9ZeIrLRzhfPMM8q/SWflXzLbnKNrkw7I/HD1+xWa1GGmlFJIsFWOHfl' +
  'y4/mrDhU4278cxHLt6eVJSXmjK6rE2cdQVf5q30mlhGJct4Iu+DdPjUU7xC1G5pLpg5g5vi1z04FwB2MDV/qphpZyk42x8aoXOAT' +
  'fu0A7dolcI4Xr0rLgQRjk6u9F08+W8p0IuPVxS/NKUYxl0yuMUGiTz82du1MRiSB8nel3bGd870fTyivLKXKKC4zjPepSJx2lvgc' +
  '9Xo0xZjFcJ7znBW9JG23ea4c8MpFx1x3rccGplI6YfnQod2Qz3iPrWVqCscp3ayg97m5M96jGWNz4Vk5h33oEppWHoPQvMejmtzv' +
  'MjGMNV8dR1KZt3SXV3xQ2no+Fy4hqyV0SxbST6vlXX27kLcSJgjEA7GPhVFpdVG1ADbvRZa8iZznFAzo+IHCvEPLPaxrzlOwTOn1' +
  'MHyrrCWdxOvn9fvXl/iPWSu6RnCXv20nFOom5iuq8N+JIcU4Tp9VEVnEEN8SNkf3+ddJfPXHLH3cdHqdNY1ttt3Ikjp6j51yuv4P' +
  'reD3HUaVblo3eXZDPemuKavVEW/pbiRN5RNsULh3iyNyZY1SbmM9RfJKtrGk4604zw+RBIauzHmjtvLBlPWi+GptzhtmWdkflhTF' +
  'Q4lw8hL/AFHhsiMxGdsNke52+VD8M3j8vIimCUts9DL/ADmkUfiUhuTXqGTfvSWjjy2iWPenJ69zB/3ReIjGU5q+89/vQrkvYfl7' +
  'S4xAyeuN/vmgtbMySuevamLdwhMkHpmqzT3cYFNzZz0puMzl3XJ96C6tTJmSiBVXw/WR9q2ZL725VovUOtbjNRlIjFV2KrtVOxNi' +
  'xtwJTyMsGcetOTiyMyy7NUGu1iauVuPSODGD45+9Sk6ftyFxnp2o1s5pZdjpvVYa2NtUGTLZ9GmLGouTPeANii1bQuQDlHfu+dS5' +
  'hMxOjikoA9PPanYRE6fH40St8wmZZ2OtClMlkip8SiseouChXCfSBbO3vL+xQjQ8uN87da31cLu+T2oeZw/Xei//AG8uP+60SnKW' +
  '+CP/ANtAeHKbCu/dpfW7QFy4R2aLFIuTpnFVnGeIFjTXbuPdhFiOeq9KlWOd43xW7qtXLTxeW3bcYzsvm10Ph7hn5ex7e9+qZmI9' +
  'Q82qPwxwiXEb7rL5m1CWcPSUtn+a63V6iOnsSkoETc/YqGiHFLzf1ENPFWO0kH/PKrPS22NuOUHG+KpuG25XrsrshWe7kq9tQIGM' +
  '/fpVhb4nvmoyuRh+pwfCpjnpQLsFWXkYxWmWXbhcgEXOZYosnl6HXal7Mee5EduUX67H7Ux6/M9Kg2dDNac7p0qW/lULsVg4HJvg' +
  'osV3HNBDi/B9bw+5ETU6e5ZB6LKKfZxXx1ftys6i7buw5LkFhIxjCOE+o19owmIZyJs+nf8AivlL8TOEvCPHPGNO7R/MN+G3WM8T' +
  'P/8AbHyrNWOcDMhljAonfJ0/irXhUghHnUjJxv3VAqu5J37s+SC7i47GN6Z08lnpbecErhv6DmopjjNxsluDjGRR77f3pK3Zbpzy' +
  'QZy5TfbptVjxm2SnCQG6hkzjFVlyzcu4tWt3nF26f5mghCRzRihFNnHbzqF9jObymwpnz2Ky5alYk23eUVKjHA4TfpQR5ckXz2KP' +
  'Y005krnSETL6+lZZsSuRJHSMkz8inYnJZYm53qUBF5U/4m29aM8wq7dK3hLc3zMUOHUH4UGm5u7VlSjBTNZQe1fnozFEfhQrmsNs' +
  'tcpp5cSsRFg3oYElAzsnlTtuWpuJm1cM9uR/vU067lW7rIi70SHEYw7lUF/83FSOmvzfSD/ehRtcTmYNFfjnpkCrqG46uPGiO3MU' +
  'K74gA/UVzpwzi8o59lGAC4nMM/IqrvGpiSJ3CKOEHIU1E2veKeIYytpzfKmvww8UR0/FLvCdRMLWpWdnfckYyfMw/KuA11yc7sbc' +
  'ZLKTjbfFJ3o3tDr9Jq9JclC7bvQCWdhz6+eUoPqiWlwLhYyMId+1cjx/htzS3G/bPdXL2xV14O8SWvEHBrGrgkZAW70FzyzAPvs/' +
  'OrbXaC3q7coyFEUO1ac64fQ+J9RpLXs5TlKIbdE7daufCepL9rUTDBKctsY75/muT8Q8Nu8MvM4CwV28quvw+1BqdLfBwxuJv22G' +
  'kF9xeeGMfNB+aB/NL8SmOpznYFPl/jWuM3kv24iKyir69aW1Umd65KTlw9PWgLpdQPuqeeN81YW7suTG+PiVQ6OSuVyuxV1BPZmA' +
  'cm9ErG/KxqISiuYud3tXV6W+X7cZG6ma4jVzSLIMInSui4RqX2UXG+CrEWWskQsSZSQ6bd64nX6hLk7mXOcHn1rq+KXyNoJC9Uzs' +
  'GK4jXTZaiMcm6yTP0pRYaO8PLzqssb+TnerrSzCWDoSMfDO9czYvhMIpmKZq2011vwlGMmM+sTPUzSLHQWpHtjKYytWJjoY2rmeA' +
  '8V/MXo6W/hnJlheqjg/aukFxu7+lVKycowOaTil5XSe6OO27RpwJYXfyGos4wjsZwdAM1KQKVgfeSXn1wVomSeUEcfGorO4rNImM' +
  'EXOX1rTOOntynhMeb1qLEdRMjgZJg6Vz/GNNd4jK1w/TqTvSGcs7QidZPy6VbSkyVcyXdw9PKj8Nt2D2kvaWm/LDMikmJ2MdeuaF' +
  'H0mntaDSQsWhjbgYPX1fjVXxa+3rsNMb53ceWdqs9bejYtTlJOmfRql4dzX78tQp77kEzgosXGhsS9nHZMGHO2adjF2zQ7UnYXtj' +
  'You/ZqxK3jBULsiFtkp86kZ70vqwuRIYyPWrWU9N7xKThHAfLcooYMVq1D2cIxOxUo9XO9IN1p6bZ29ak1pz57UqwCZh5jvkTz2f' +
  '+q+f/wAf9BGz4hs6rbOpsW9/Pl5h/Yr6CUzvXiv/AKiNKc/BL4Yi+1hzephx9361m8WPKtHbfy8kySk9e/QKhqdOWHTsckYzyPca' +
  'Y0d2Eoxto8yoHq9GmNVYbk4ie5BNvUqKS1Vy5cubiER282s0kcaa5d5jKhv2SjX7ZK4yzg70ndzahG1FRLgtAtzFzUrnIKue9C5W' +
  '5dwG8nb0o2otkL0vZrieXPluU1pNIWxlJGTnH1oJWtOWNMwFVcufOtzxGyj1TJW9TclC3yxOveiCS0+4Ly4qUJ3HFuUceWGlvakZ' +
  '4Tvkpq6MYi9USkdQEZgdcFIGyWxjBWUGMsxPT1rKo9U0+PYW3BvCPTtsUxZu808xnki4yZN/8aWsx2hGKpymcfI/Z+1a0+qb8Lty' +
  'VqcIQmxj5zBxnHqjQi15pO/MmfWoylgBdml4XHbfbr8qkz8xfJKKlKTFUwY7YK53i/Drkrs5255jJzh7elXk5OyL170pqUk4TIbv' +
  'rUqyuXNByXvaSjmQIb0nq9FddPJjBWE43AN0By/56V0d+yRlJIyYjup0KDGEV93o9PX40XbPAvjG54d1twx7SxqME7a4BHInruHy' +
  'K9i4R4y0essRW5GImcLv8MV4TrOGlu57S2ETOXFW3C9a203ivTKofXDSVLNvVOPX9Lr9PJt+93FarvAcDTazWWR91kSPmY/iualx' +
  'S7bgBPRgnSV9f2jV34E1VzUcUvEy0DARgqKPqHnV2li+4vkvwy4kSN6heT35OPezit8ZGWqhlxie3pjpUL4exy71YgWj7G2TfPzq' +
  '5tZAEMPrVNpMuROpvVpp8ICOxjGWgBqUFF2dl86uOD3T2ETLzY3wVS6ocsZGMOzVpw0lC3zOImAN6sSmeKXUgDJfdXHo7P7Vx+ol' +
  'zaiapnGcenTFdDxPUsLiiYcxDrnbP81zsoCyZZzJz7oLs7G9KRCxd5da28O4P9qsNPqZRvW4jyvNg3+1VEJkOIw3XmMb9e9S1smy' +
  'pHmJRRE36OflUU1c11zR64ukmE7N5m79nGT7ferPSfiJbu+ItRG5Jt8NhYeWWBlKYjk+uMdK5Tjuqb0bV+GGV6PK4ernZ28sNKR0' +
  'vJaZXDkjhZKYwbK/EwY881Lkmnr3BeMw45ZNVp2UbEomOYxJd85Pl96pPFPih4VxHT6PTzIXD35s8Yc9A+QtR8Fay06GUIvLGERY' +
  'y/VCLFcvyy/KqXjcOG8a8Sai9zS/oyhZc/plLH2DzN6xc7pZJt1svEejhctRv3TmlCM5YMkcmQ69d9/lT+pI3pWoQnEVyx2yZM7/' +
  'ACSvGOJcRuaziV3S6Ync1UbjmETDJ7J5GA36GX0pu3xPX+HtPLlvstWS5pK80VEyZc+hn44pM6z9evXtJGxo7yY52CK742emPWvJ' +
  '/C+s1uq4tc1umnK1DTS/qSVRy/p36vUx2rteDfiHoNfahbZt/U4MloUynRenXNK2tPY0nNa09stRlcldcdGUlVz33U+Vbll9bksW' +
  'nF+IGt9nag45wkncPJasOE2427fK7ob+Xxqj0tl1WowHQOX1DtXTaW2RtRiC4MZTC1YHQHDjt1qVDjnp5UStRitOflS/Pz6kgdt2' +
  'mVA37b0lpY51V2bLO2A8qVDz02qMHfC1LofChQ96S574pAWsaysdz+aVYFz4kiY9e1eWfj/pY3PDegvuFhqZQN/+UH+xXqBOBclE' +
  'zkcVwP416aE/BpfeaRptXaup5jmP81LxY8K0OhuR1RcnsRAPVO9GvTYxZTWMSSp1V8qX0fELjquSUgjL3g27vnTmvhC9Y9lL3cyD' +
  'J1aypa8JhQBY5ClbwXfaKGYSyuN3arG7ZY2SK5cgvmHSqzU3J6WF1DcvEcd0Y/8ARQZptO3JpLOAUklMXXkgAnumP5/mh6WcoyCQ' +
  '/pc5fWpXsKqbONvlUoD+uzPfHKOX13otqP8ARiPaIr8qUJsrGoDbLj4bFOMoRsBFycofYpAlqbhKceU2HFI3nN1cpv8AamZ7SR8+' +
  'lL3MM81RPJg3ayoSmD07VlB63AYpgTMQE6YqYydjOTpjpjvS2j1DqNLanFOWUBMepRS/AuFpfeYssI4Qx5eeapOCW2RK4sDlH3Vc' +
  'svP4UQ5+djsQDqu60FvEZltDmUfdMAK7fSie0MAm44NurUEbqkaBci7SWj6h5SJJI5c70vekRsZwrt6Z+FCIucIGfSkZNud8s2sl' +
  'zlZpKPugdFe2dz5U9yYjlQy43cdq0PIIAZ65c5+PmUUhctN2PLOOJ43H4dqrpQlppLhwO+TtV7IjPOcGN171r2dveMgmZOvlUoFw' +
  'rW25y9nc0tt5jBNMufnXXeF7v5XjNqOA5oSiimcbdq57TW7cJ5G1BPNx86tOA6a3/rVi9G6XJqx65DPb7NSX1quw41aOcmScshNv' +
  'PBS2pSNuRvnOD61viN+UrZzO4gfJKFrFyb9VrbnE9EGWS9qehNDYznvSWkWMMY2xTkEx17VYULULO7EZbu5ttmrOzP3IGTmwZqqc' +
  '+3ig9fjVxpuZjEIRj55HPR3qordf70ebbIrn54qoVzsPTOxVtqz3Zbm/XbrVXE3kZxso+SdvnUqxXXJcuusyDfPSm+MLp5WNVbDO' +
  'cTi9EezSd6MrmqsNo52UgIjuqm371e6jhV/iWhY6ezO4SMRyYy/FOo5+O1Ti7cnxexFsXo2pMOeEpRhlCLh/S9qQ12og8CdDp9dc' +
  'v6yBEiyiMZBjMR65xjC7bOaBxniTqW1wuMm3fiM9RNELdvfAeUpHQ9H0qr4Hc0Wo4r+RldeZnG3KEHM1k+6C5xlTD23U6VzzpZdL' +
  'HgXGeL8K0t3ScM0mu4lqtbfzcYQZQtRwCyTobLjJjOKLHVX9HxPV6e/eG+XVkQXdzsh0A3Or3r3Dh+i0XCtBDh+mjCzGMQ5Ibqob' +
  'vdXzevevIbGn0/GPxi1mlndJ6ezLmvRhhjJx7o52Fc532xXM1UrN2PD+GcR1ctPcuXZkW7rLeJRtQyZhJUQcGMG7t3xS09ZpuPNu' +
  'xcLtqNmUmbbMSuw3QR2653AyJ5FdT+IXFuF6OzCHDtNC9qrUgjCMM21HY5TrhR8hw9a88vcbu6TXXr+vnfb0oqSnCXK4xgJYwB0N' +
  'jGKu117x1vBuHXdDor9y3ZkaeMvdGZBiPSQnR6fSt8E8R37euu6HXXG/bFY3R98wGTOMS69cZrn+G8fu8YgR0pL2QsGTMIrjORyK' +
  'mDp5V1HDOJ6LgtmI8l+7GTJnciSkq5e3VwGeu1Tdd7lP26nXZ8Ftl3luQeZiLHDsnc889atdTxTTcNtW56iXL7SQQifqkr0Cuc0H' +
  'E7ek4VHi2olyR1E2duEdzCpynzytcFxjxNquIcZdXck5ty/pwi+7bOoffru5rr+7xxsn17XLVc0Zx07GV6ISIy2yUxauF2EZHc39' +
  'HvXG+GdJxHiWks6i/wC207KOZSmJKRnYjnrt3a7G3D2cSAuImD1rctsYymuN35ctuSuEMlLcLzK3O5LrKSn0KPeC5CUZyIssB863' +
  'pNOaaxG1nmx3861EFkoetCtjzNFuOI1GGN0qonWs7bVvNawUAL1tjL2kcEnZHo1y34naX874B4vbRJQtlxMZxyyFT5DXYSiSMJ1q' +
  'l8RaGeu4JxLS5/8APprts+LBD71LxZ18kQu4t2rhl5YZz3Qkn7Vb6jVewtQZHMe0i7vZClNJoISuxtycPJITPTKIfIaPqownp5Lu' +
  'RD5AoP02+VYvWjt+8z3t4xkaS1sG5NAAJinyaHpb3uyk5EDbzpvUMLUWWP1I5z3xj+WgVgZucyuMJUbkubo74XNFQhPIbYzQnd9M' +
  '4/vQAzGLfjKRGMgDz3/+K1GYMYmQDFC1MRuXA3DY9Kwk9V8j5UEL+93PUaBMefr3o93HMxKA5ztQakb1lT3rKD0rgivDbQr7sIxf' +
  'iRM49M0+ZHIDtj1qu4Jk0NrJnMB6+hT8ph+qRHO+7QTjiM5TBzJyrvvW8ktsO+zQ43YPSY56b4yedSjIdyT8t6ER1V0hEBHlNjqn' +
  '1qgv8W4hGUpXrEI6eAsZkWSY9B+1X1zTt3KehUbdmMbbbnEm5RcY2o1FJo+I6rWTtMdHdI3ES5MADuh2+e9W8ndwd/lRZELUQIgG' +
  '75n96WLsbkli536460ZvWSnE2ZRy9DJmtWrRbblwZLccpLtsbHp/ehzhGa5gCvY3anblMlLMUj2VFqUjc5gYCn+E644bq9JqXf2d' +
  '6M08w2/lqtUjcyjh86m+/Pfb/afB6Vi9besce0VieljqrQ4kEjDsjhP7fKqbVy5pw7bCUz4f1U+JeE2C81yxFi5dzD/3SOolmcPQ' +
  'PpXVj6dsZYZMYNsZpnnQEDc2pbTpyuDGetFlILfljpRKlbkTuw5kMSw+e/Rq0JytwkGQIrnPXfFVWhPaSk4N0GrDUMpWZZU3D7hR' +
  'FZrrj7LbKqnw3oWmhbjO3OQyiSjKZ5g7lZq1C3F6ycZzUrcpWLhkCPRXobdX4Y+9WDr9JwDhMW1qbOlgyhP2tueXIp55+3St8f18' +
  'OC8G1muIEvyliV+NtcczEUB887eqmN6otBxniOi4bqHSaX85Zsw9pbebGBXJl64N8dardbw/xP4w4PDUaXidixEnGUbM4f07zGWR' +
  'dlwJ0c7x3zWbv4s68p8UcJ1vh23puL8dU4lxfm1M7JLBbmycsg7RGODsyDzql09y7wnU29ZYQ1NqZdZ9cT8/TG308qvfGfg/j/Br' +
  '9uXHdTd1vtoMvbNydyIr+nMgxJTODrgXLXNX9TfjFhdjhdie6dQ3z12D55rjbd+vV/gtx3iZ1H4neINPw/U2I6u9PXX7mXUSTmtw' +
  'xuG3Vc4exjGKR8CcW4npLWt1Gk1DG9qZlq9fySuSMZXccIy653qm1dqdmMvaX7SzuSI4HnmZMo9Mbhv5NWXBbGojpJX42fZ6Jkxg' +
  '5/8AJIxzPxMBl7IHSr8cvxX+X8nR67xRLw/xXT29VC42LkCdu9F5ozBMsnqJIz8ztXY6LxpCenlcnEZKDGcSUbmy4y5O47mO1eR8' +
  'e40ceu2Y6u3bJWsgi4TJkTvsBv5Utd4tc0Ostz0WpnCyAyhGWDbqJ5b7VNPTMMd/uj1L8xwm/e/NWtDbs3IspEeXljGSOZB2zlNs' +
  'G3SrDQ3LVv2F+AOoyMpSCRFwmCKYeo7neua8H8J4v4lLbo7LyXcuZuzEU5lzsOMfKuznpvyd+ej1FyzGVk527aeZZGMRHs9Hemq1' +
  'hMLl6yMeIcT0el4TpLkCFm8yL1xeW3zKuQ6rnAGMVbcO8GS0WrjqYNq7fg8xLVWScI7K8scm691cGMUtwDiunsYheYaXMlhdVYsj' +
  'bE0Or122BK6iyz08pzlrLPvAEoyzzCdnHTfG1dJPPU/L+PGXx0fCL2tuWJx4gWC8TQbIkWO2Hdd+vR7UWzqIy1M7BcSUJZxgBMdD' +
  '965qzr+IWNJePbTLcYykXSHM20M/M23OwvpXDR/ErjGq11vVSt6SMYBzwhCXvGE3y5EyOCtXLU08lw1XssmGP6m+E7dyjRcmdq5v' +
  'gXEXV6PT3DUQv/0hkkhF6ZQ6PXaug01xuW8y6inSrK52aTudA9ayAHStTVkB86mAVtlmMYrK3itNBvtSuunGGkvzkZI25KegU1iq' +
  'nxPf/K+HeKXnPuaW45//ABalWPlPTX/zFy7qcYY3GIeZy5qV+GbYGwC47fBqVjSeyjyx6c2XDnLjGfpW9X7kcH6nGPWucanCsrkL' +
  'N2MVjmSbZ6bFT1eo54xt4BJbFI8SsM7sLkFZySOMbGN8/ei6eWee5Mcjjfzqh9g8u+M4z8KUvyYRJCZO1MyvR5HrnGKr7osuZ/ze' +
  'ghz82Vcru1m70Nh61uUT3kAqMP1IerQRuf8Akd8uajg3U3zWXpBeTHl+1ZzD86DGOXY6VlE5MdetZQehcLfZ6O2xNiIPpsBUtReJ' +
  'au3aZDLqZFDzzUOFTPyNmYmcDudw2olq1G2JERyqqrur1d+/SgLp5s4yk22ESSRyYU88dt8/Siknu/eoe0kgYX571kGb1jgHG7v9' +
  'KEMwng2zk6JQ4xLcQ3XL1VfvWQFMKZPXFDjK68zcgQR2xLOTz/eisup0Q33x3+PwoEpb7AfAxWmEnUSuFx5UwD/frUJS5XDtE8ut' +
  'ErUpA5d8dqlaIy6ACULKOSLjPVxU7X61yJ6VLxZ1ucPfHdw9qbnbJxix/Vil2Q9CjaS5mEpSMo4M+VZrbofCeonZvX9PzPLOCm+2' +
  'e/2Cn7jzzZdO2Ko+BSlHUwv745kfgn/VXch6mztt963OOdWOmUt59alqZRYArkclQszi24gY71KUiaRY56/Hp51UouhmWbhJyimS' +
  'rHWzteziw25kxv361WQhzz9nHMVNsjgahqtRKxG1avZi5dk6+o1YRHiJySgdeVHJ5Ua7o3i1iWjjP2bfi2iZ1jzCZPhv1pTVaqEp' +
  'JOUbcQFbiAnx6Gc9/KuZ4J+InDoceuy1t+5HQafUy0lm/BzGeIozTGZZk4Dp3xU3pXtek0lnTaWFiEY8gYTG0vj2otnTWtNajasw' +
  'jbtxMRhEwBmkeBcY4fxrhdnW8L1NvU6SQxjcg7OHD8MParEcmc7dq1LGaqfEXAuH+IOHT0PELHtbLmRv+mWEJHqC182eJ+A3eE6v' +
  'U8N0E7GruRlizcJhbuZVBeguHO5vX0d4wvtjgOqYzYSlGMRHC5kDh88NeOR4dpY23ErNllmT70RHJ1V2+X81zzm+Po/osbca8Z4n' +
  'oOL6DX2rHGtJe0dy9HmiTTllFysoSNkMvRd8ZrrDjun1us4bwm1YjatEmzCEZCMcJv2zsq+a+Vei8Z4Nw7W+H7PDtbwm1xPTaS7K' +
  'cbkbjCVuUsZlGR26G3l6FeecV8N8P0fHeH8TsQ0/DrWkZ3rtluSm3I4wdd8qqvTb41LPif8AnuOX7q2fh5w/80zjr7tuRnlsTvW2' +
  'SdMDJHt0wtVXHPCN61p+bQN2+ksXLcoRJMfMcC4U29a7+OujrNFatxkDGARuGJCHmPXOeue1ZLSxW1Yldu6mTIBTJbz0Bcqb+e1T' +
  'T6E/DjcLYr/BHi6XDuCw4Lp7hG4wI6u7KPLKLlfZxe2yD8Mm6r1MuIWNaMxt+0nEjJtmNg7ebhw58s15xdY3fEWp4ZoI2blmMiVy' +
  '9D/mgSy9MZxjHRGrCOrucLnCMpTzORaJcqxirhZI7G4571mdfLv4s8bbHaae9b1OpLNrFyULfN7JiSw5A2XfKmPNHNdnwjh1jS2b' +
  'V3XWDQh70bduc5vzjhI58smHOAryzwh4K49o/FsfEGt4hp9X7QbZZhbkECWSPVwY6j5ua9YseINRppW7evtXLFmXve0smZZFMzP9' +
  'x3cPTFaw/wCs5fkyzhfjHFNZpOG3NMRuW9Pqua3GcoqxHdjzDgWOepnfrXGW9NYvaf2s7UGRKMSaBINxHHV3N++K9L41qbfG/Cus' +
  'nCMua1ElbnjlZSi5HCbCnR7PrXn+i0DK/EdM2RiMjm5iUgfePLOelay1tje+uy4NpdDwsZabWW5TlGRK1yYHB5nde9dpoJyuaOzO' +
  'e0pRJJ5ZK8s4dav29dbtQZJKQOXOd/8AuvWLcS3ajAMEQPpWsYx+Rsyq/Kp4xWo5OtbrbkysaytJQY/GuW/EbV/l/CHFoxuRLrpZ' +
  'sYrugnM/Srri3FLPCtM37uXtGJ1knavE/wAQfFFzUWruindJarWGbkR2s2h2MdlRyf3rNvxZPrg4S5I7dcDkfSldWyiiucuaOzCK' +
  '5MKB9CltVmcwHGNzHlWWqAT5omdnoPlS8pFsuQJZSeV9MFM3LYQyLgx8KrbxKUNRI2xMNvgUFlpxv3owHOdl8tloV55YOcqdahw+' +
  '9KBnmMyO/XO9R1E5MJGd3r60I0yzFVzUdPLF1z8KhFzacuWt2xJqdgaFZey6jd69a1scvnmsvObkX0xWo7yj6O9A5cTJ8KyoSwua' +
  'yg7rg5jRWztyn7U1objqJQ58e8ucbd2srKDdq7KcZDj3V3+dSVy7/OsrKEC0+efU3GSscBnpTTEi4AArKyihPX5Utcd6ysolD6y3' +
  '3ollcvzrKypeLOiedbtKL61lZWG4t+ByeS6f8ZGPqV0Mv5rKytzjF63qtXPQ6C5etxjKUIqc2f4rnY8T1XFL1yV+6kY7Rhb92J9N' +
  '35tZWVUPx4jq9HpZXLeom4YgS3P1Y+NdHdvPFdH7TURiSjkOXPTPrWVlB5T4m4rqtTqNVZuTG1YyQt493bG7515zc1F6Wut6Quzh' +
  'bt2Ll6PI4ebBlz5uevXpWVlS8ZekeEOP8S8Najw3Z4Zqp2bGoIl6yuYXMouTtnmdzDXvmm4tqJRuc3I4dsj51lZVg4/x3x7Vut1e' +
  'hkWpWIWpcsWPR5RzXB2dJYZMpWozkwVZb74O3SsrKlfY/R/0Bsai7qWMblyWI23kw45dxwem7s155+JHENRDiUYxuIXLSS9QZbfC' +
  'srKldfz/AOsHwrxLV8L1mg01u9K7p9Zlu2r3vR28jtXofiW1+S8PajV6e5dtXYwxFjNwZxueVZWVG/wf6yvgrguihwW5/S5ljGTK' +
  'TlVz1oAmrtysXYQYShIcGFDp+xWVlSsY/wBa14Z4nrdRxDTxu6q9ONzmJRZbJ2+ldjHU37U7lkuzlbtyOWMt8Ljf069vIrKykfNx' +
  '+hf/AFdxhux0Tqls2mW2N54DHN512HDdY3uGzuTs2WZMxLlc4Q261lZSdcr/AGqx4HprU+IxWPf+a7ntWVldcXPNs3K3WVlbYZWd' +
  '6ysoPPfxf4pqOE8H0d/TchOc5GZGQ2O396+f9bqbt/WXbtybO5d96cnq1lZXO9bnGrn/AIovmlakremPYKysoAaxY6XJ/wAik9VJ' +
  'jp72MGZH7FZWUGaIPa47RHFb1G0JPesrKECj+lPQqdvq1lZQqN4xbJd81GHWsrKA/M4KysrKD//Z' ;
const QUEEN_DP = Buffer.from(QUEEN_DP_B64, 'base64');

const PAGE = `<!doctype html><html lang="ur"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>QUEEN-MD Panel</title>
<link rel="icon" type="image/jpeg" href="/queen-dp.jpg">
<link rel="apple-touch-icon" href="/queen-dp.jpg">
<meta property="og:type" content="website">
<meta property="og:title" content="QUEEN-MD Panel">
<meta property="og:description" content="QUEEN-MD Panel - POWERED BY ASHU">
<meta property="og:url" content="https://web-production-817a2943.up.railway.app/panel">
<meta property="og:image" content="https://web-production-817a2943.up.railway.app/queen-dp.jpg">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="QUEEN-MD Panel">
<meta name="twitter:image" content="https://web-production-817a2943.up.railway.app/queen-dp.jpg">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
:root{--gold:#c9a227;--bg:#101010;--card:#1a1a1a;--line:#2b2b2b;--txt:#f2f2f2;--mut:#a8a8a8}
body{margin:0;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:var(--txt);background:var(--bg);min-height:100vh;padding:18px 14px 92px;font-size:14px}
body.nologin{padding-bottom:24px;background:#0c0c0c}
.wrap{max-width:640px;margin:0 auto}
.hero{padding:26px 16px 20px;background:var(--card);border:1px solid var(--line);border-radius:22px;text-align:center;position:relative}
.hero .crown{width:96px;height:96px;margin:0 auto 12px;border-width:3px}
.goldline{width:56px;height:3px;border-radius:99px;background:var(--gold);margin:10px auto 0}
.hero .live{position:absolute;top:14px;right:14px}
.hero .sp{flex:1}
.hero h2{margin:0;font-size:26px;font-weight:700;letter-spacing:.4px;color:var(--txt)}
.brandline{font-size:11px;letter-spacing:2px;color:var(--gold);font-weight:600;margin-top:4px}
.top{display:flex;justify-content:space-between;align-items:center;margin:14px 2px 10px}
.top h1{font-size:19px;margin:0;font-weight:700}
.live{border:1px solid var(--line);background:var(--card);color:var(--mut);border-radius:999px;padding:4px 11px;font-size:12px;font-weight:600}
.live i{display:inline-block;width:7px;height:7px;border-radius:50%;background:#2ecc71;margin-right:6px}
.stats{display:grid;grid-template-columns:1fr 1fr 1fr;margin:12px 0;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:6px 0}
.stat{text-align:center;padding:12px 6px}
.stat+.stat{border-left:1px solid var(--line)}
.stat .num{font-size:22px;font-weight:700;color:var(--txt)}
.stat .lab{margin-top:3px;font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.8px}
.stat .ic{font-size:16px;display:block;margin-bottom:4px}
.card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:16px;margin:12px 0}
.numrow{display:flex;align-items:center;gap:11px;background:#141414;border:1px solid var(--line);border-radius:18px;padding:12px;margin:10px 0;flex-wrap:wrap}
.numdp{width:44px;height:44px;border-radius:50%;background:#262626;border:2px solid var(--gold);display:flex;align-items:center;justify-content:center;font-size:19px;flex:none}
.numinfo{flex:1;min-width:120px}
.numbtns{display:flex;gap:6px;flex-wrap:wrap}
.card h3{margin:0 0 10px;font-size:15px;font-weight:700;color:var(--txt)}
.mut{color:var(--mut);font-size:13px;line-height:1.55}
.big{font-size:20px;font-weight:700;text-align:center;color:var(--txt)}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid var(--line);flex-wrap:wrap;font-size:14px}
.row:last-child{border-bottom:0}
button{background:var(--gold);border:1px solid var(--gold);border-radius:999px;padding:6px 13px;font-weight:600;cursor:pointer;color:#161300;font-size:13.5px}
button:active{opacity:.85}
button.small{padding:5px 11px;font-size:12px;border-radius:999px}
button.ghost{background:#2a2a2a;border:1px solid #3a3a3a;color:#ddd}
button.red{background:#2a2a2a;border:1px solid #3a3a3a;color:#f0a3a3}
input{padding:9px 14px;border-radius:999px;border:1px solid var(--line);background:#121212;color:var(--txt);font-size:14px;flex:1;min-width:0;outline:none}
input:focus{border-color:var(--gold)}
input::placeholder{color:#6f6f6f}
.flex{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.flex input{flex:1 1 180px}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2ecc71;margin-right:8px}
.pill{display:inline-block;border-radius:999px;padding:3px 9px;font-size:11.5px;font-weight:600;margin:2px 3px 2px 0;background:rgba(46,204,113,.12);border:1px solid rgba(46,204,113,.35);color:#9fe8bb}
.pill.blue{background:rgba(201,162,39,.12);border-color:rgba(201,162,39,.4);color:#e3c86a}
.pill.grey{background:rgba(255,255,255,.05);border-color:var(--line);color:#cfcfcf}
.chip{border-radius:999px;padding:6px 12px;background:transparent;border:1px solid var(--line);color:var(--mut);font-size:12.5px}
.chip.on{background:var(--gold);border-color:var(--gold);color:#161300;font-weight:700}
a{color:#e3c86a;word-break:break-all}
.logbox{background:#0c0c0c;border:1px solid var(--line);border-radius:10px;padding:12px;max-height:52vh;overflow:auto;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;line-height:1.6}
.logbox .t{color:#7d7d7d}.warn{color:#ffb84d}.err{color:#ff7b7b}.info{color:#e3c86a}.okc{color:#2ecc71}
.bar{height:8px;border-radius:999px;background:#262626;flex:1;min-width:100px;overflow:hidden}
.bar i{display:block;height:100%;background:var(--gold);border-radius:999px}
nav{position:fixed;left:14px;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));max-width:600px;margin:0 auto;background:#1c1c1c;border:1px solid #333;border-radius:999px;display:flex;flex-direction:row;z-index:9;padding:7px;gap:2px;box-shadow:0 10px 30px rgba(0,0,0,.55)}
nav button{flex:1;background:none;border:0;border-radius:999px;padding:5px 1px;font-size:9.5px;color:var(--mut);font-weight:600}
nav button .ic{display:flex;align-items:center;justify-content:center;width:34px;height:34px;margin:0 auto 2px;border-radius:50%;font-size:16px}
nav button.on{color:var(--gold)}
nav button.on .ic{background:var(--gold)}
.tab{display:none}.tab.on{display:block}
.login{max-width:400px;margin:0 auto;text-align:center;min-height:calc(100dvh - 42px);display:flex;align-items:center;padding:8px 0}
.login .card{width:100%;margin:0;padding:38px 30px 28px;border-radius:24px;background:#151515;border:1px solid #33302a;box-shadow:0 24px 60px rgba(0,0,0,.55);position:relative;overflow:hidden}
.login .card:before{content:"";position:absolute;top:0;left:0;right:0;height:3px;background:var(--gold)}
.login .crown{width:92px;height:92px;margin-bottom:16px;border:2px solid var(--gold);box-shadow:0 0 0 5px rgba(201,162,39,.10)}
.login h1{font-size:29px;font-weight:800;letter-spacing:.6px;color:var(--txt);margin:0}
.login .sub{font-size:11px;letter-spacing:2.6px;color:var(--gold);font-weight:700;margin-top:7px;text-transform:uppercase}
.login .welcome{font-size:13.5px;color:var(--mut);margin:16px 0 0;line-height:1.55}
.login .lab{display:block;text-align:left;font-size:11px;font-weight:700;letter-spacing:1px;color:#cfcfcf;margin:24px 0 8px;text-transform:uppercase}
.login .passwrap{position:relative}
.login .passwrap .lock{position:absolute;left:15px;top:50%;transform:translateY(-50%);font-size:15px;opacity:.75;pointer-events:none}
.login input{width:100%;padding:14px 46px 14px 42px;font-size:15px;border-radius:14px;background:#0f0f0f;border:1px solid #343434;text-align:left;letter-spacing:.4px}
.login input:focus{border-color:var(--gold);box-shadow:0 0 0 3px rgba(201,162,39,.14)}
.login .eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:0;padding:8px;font-size:16px;cursor:pointer}
.login .loginBtn{width:100%;padding:14px;font-size:15px;font-weight:800;letter-spacing:.4px;border-radius:14px;margin-top:16px}
.login .msg{display:none}
.login .msg:not(:empty){display:block;min-height:0;margin-top:14px;padding:11px 13px;border-radius:12px;background:rgba(220,60,60,.10);border:1px solid rgba(220,60,60,.35);color:#ffb3b3;font-size:13px;line-height:1.45}
.login .foot{font-size:10.5px;color:#7d7d7d;margin-top:24px;letter-spacing:1.8px;text-transform:uppercase}
.login .foot b{color:#b7b7b7}
@media(max-width:420px){.login .card{padding:32px 22px 24px;border-radius:20px}.login h1{font-size:26px}}
.crown{width:104px;height:104px;border-radius:50%;margin:0 auto 12px;border:2px solid var(--gold);overflow:hidden}
.crown img{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block}
.msg{min-height:20px;color:#f0c98a;font-size:13px;margin-top:10px}
.iconbox{width:40px;height:40px;border-radius:10px;background:#222;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-size:19px;flex:none}
.dpimg{width:44px;height:44px;border-radius:50%;object-fit:cover;border:2px solid var(--gold);flex:none;background:#222}
@media(max-width:420px){.card{padding:14px}.stat .num{font-size:19px}}

/* halki professional animation */
@keyframes fadeSlide{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@keyframes popIn{0%{transform:scale(.82)}55%{transform:scale(1.12)}100%{transform:scale(1)}}
@keyframes softFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
.card,.hero,.stats{animation:fadeSlide .45s ease both}
.stats{animation-delay:.06s}
.tab.on{animation:fadeSlide .35s ease both}
button{transition:transform .16s ease,opacity .16s ease,background .2s ease,border-color .2s ease}
button:active{transform:scale(.95);opacity:.9}
.chip{transition:transform .16s ease,background .2s ease,color .2s ease}
.chip:active{transform:scale(.94)}
nav button{transition:transform .18s ease,color .2s ease}
nav button .ic{transition:transform .22s ease,background .22s ease}
nav button.on .ic{animation:popIn .35s ease both}
nav button:active{transform:scale(.93)}
.numrow{transition:transform .18s ease,border-color .2s ease;animation:fadeSlide .4s ease both}
.login .card{animation:fadeSlide .5s ease both}
.login .crown{animation:softFloat 3.2s ease-in-out infinite}
input{transition:border-color .2s ease,box-shadow .2s ease}
@media(hover:hover){
 button:hover{transform:translateY(-1px)}
 .numrow:hover{transform:translateY(-1px);border-color:#3d3a2f}
 nav button:hover{transform:translateY(-2px)}
}
@media(prefers-reduced-motion:reduce){
 *,*:before,*:after{animation:none!important;transition:none!important}
}
</style></head><body class="nologin">
<div class="wrap">
<div id="loginView" class="login">
 <div class="card">
  <div class="crown"><img src="/queen-dp.jpg" alt="QUEEN-MD"></div>
  <h1>QUEEN-MD</h1>
  <div class="sub">Admin Panel</div>
  <p class="welcome">Welcome back. Panel kholne ke liye<br>apna password likhein.</p>
  <label class="lab" for="tok">Password</label>
  <div class="passwrap"><span class="lock">🔒</span><input id="tok" type="password" placeholder="Panel password likhein" autocomplete="current-password"><button type="button" class="eye" aria-label="Password dikhao" onclick="togglePass(this)">👁️</button></div>
  <button class="loginBtn" onclick="login()">Login</button>
  <div class="msg" id="tokmsg" role="alert"></div>
  <div class="foot"><b>Powered by Ashu</b><br><span style="display:inline-block;margin-top:6px">205 Commands · 10 Servers</span></div>
 </div>
</div>
<div id="appView" style="display:none">
 <div class="hero"><span class="live"><i></i>Online</span><div class="crown"><img src="/queen-dp.jpg" alt="QUEEN-MD"></div><h2>👑 QUEEN-MD</h2><div class="brandline">ADMIN PANEL · POWERED BY ASHU</div><div class="goldline"></div></div>
 <div class="top"><h1 id="tabTitle">Dashboard</h1></div>

 <section class="tab on" id="tab-dashboard">
  <div class="card"><div class="big" id="status">Check ho raha...</div>
   <div class="mut" style="text-align:center;margin-top:6px">Uptime: <b id="up">-</b> &nbsp;•&nbsp; Restart: <b id="rs">-</b></div></div>
  <div class="stats">
   <div class="stat"><span class="ic">📱</span><div class="num" id="count">-</div><div class="lab">Connected</div></div>
   <div class="stat"><span class="ic">🌐</span><div class="num">10</div><div class="lab">Servers</div></div>
   <div class="stat"><span class="ic">👑</span><div class="num">205</div><div class="lab">Commands</div></div>
  </div>
  <div class="card"><h3>👑 Owner &amp; Bot</h3>
   <div style="font-size:19px;font-weight:800">✦QUEEN-MD✦</div>
   <div class="mut">POWERED BY ASHU</div>
   <div class="mut" id="ownerLine">Owner: -</div></div>
  <div class="card"><h3>📱 Live Sessions <span class="pill" id="sessCount">0</span></h3>
   <div class="mut">Abhi connected numbers.</div><div id="nums">-</div></div>
  <div class="card"><h3>💻 System</h3><div id="sys">-</div></div>
  <button class="ghost small" onclick="forgetTok()">Token bhool jao / Logout</button>
 </section>

 <section class="tab" id="tab-channels">
  <div class="card"><h3>📢 Channels — Auto Follow</h3>
   <p class="mut">Channel ka link ya JID add karein. Add karte hi <b>SAB connected numbers</b> us channel ko ek saath (bari bari, safe gap ke saath) follow kar lete hain. Us channel ki har nayi post par har connected number se auto react bhi hoga.</p>
   <div class="flex"><input id="chlink" placeholder="https://whatsapp.com/channel/..."><button onclick="addChannel()">＋ Add Channel</button></div></div>
  <div class="card"><div class="row" style="border:0"><h3 style="margin:0">Channel List <span class="pill grey" id="chCount">0</span></h3>
   <button class="ghost small" onclick="applyAll()">🔁 Apply to all now</button></div>
   <div id="chlist">-</div></div>
 </section>

 <section class="tab" id="tab-groups">
  <div class="card"><h3>👥 Groups — Auto Join</h3>
   <p class="mut">Group invite link daalein — connected numbers join ho jayenge, naya number pair hone par bhi khud join karega. WhatsApp restriction se bachne ke liye ek ek karke gap ke saath join hota hai.</p>
   <div class="flex"><input id="grlink" placeholder="https://chat.whatsapp.com/..."><button onclick="addGroup()">＋ Add Group</button></div></div>
  <div class="card"><div class="row" style="border:0"><h3 style="margin:0">Group List <span class="pill grey" id="grCount">0</span></h3>
   <button class="ghost small" onclick="applyAll()">🔁 Apply to all now</button></div>
   <div id="grlist">-</div></div>
 </section>

 <section class="tab" id="tab-react">
  <div class="card"><h3>😍 Auto React Settings</h3>
   <p class="mut">Channels tab mein lagaya gaya channel hi auto react ke liye hai. Jab bhi us channel par post ho, jitne bande pair/connected hain utne hi react auto hon ge — har connected number se ek react ❤️ 🔥 😍 👍</p>
   <div class="card" style="margin:10px 0"><span id="reactInfo">💡 Abhi - numbers connected hain</span></div>
   <div id="reactlist">-</div></div>
 </section>

 <section class="tab" id="tab-logs">
  <div class="card"><div class="row" style="border:0"><h3 style="margin:0">📜 Logs</h3>
   <label class="mut"><input type="checkbox" id="autoRef" checked style="flex:none"> Auto-refresh</label></div>
   <div id="logChips" style="margin:8px 0"></div>
   <div class="logbox" id="logs">-</div></div>
 </section>

 <section class="tab" id="tab-servers">
  <div class="card"><h3>🌐 Servers</h3>
   <p class="mut">Sab servers ki live state aur capacity.</p>
   <div id="srvlist">-</div></div>
 </section>
</div>
</div>
<nav id="bottomNav" style="display:none">
 <button data-tab="dashboard" class="on" onclick="showTab('dashboard',this)"><span class="ic">🏠</span>Home</button>
 <button data-tab="channels" onclick="showTab('channels',this)"><span class="ic">📢</span>Channel</button>
 <button data-tab="groups" onclick="showTab('groups',this)"><span class="ic">👥</span>Group</button>
 <button data-tab="react" onclick="showTab('react',this)"><span class="ic">❤️</span>React</button>
 <button data-tab="logs" onclick="showTab('logs',this)"><span class="ic">📋</span>Logs</button>
 <button data-tab="servers" onclick="showTab('servers',this)"><span class="ic">🌐</span>Server</button>
</nav>
<script>
var D=null, logFilter='all', LOGGED=false;
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function dpHtml(dp,emoji){return '<div class="numdp" style="position:relative;overflow:hidden">'+emoji+(dp?'<img src="'+esc(dp)+'" alt="" onerror="this.remove()" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%">':'')+'</div>'}
function fmt(s){var h=Math.floor(s/3600),m=Math.floor(s%3600/60);return h+' ghante '+m+' minute'}
function ago(ts){if(!ts)return'';var s=Math.floor((Date.now()-ts)/1000);if(s<60)return s+'s';if(s<3600)return Math.floor(s/60)+'m';return Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m'}
function tok(){return document.getElementById('tok').value.trim()}
var TOK_KEY='queenPanelToken';
function saveTok(t){clearTok()}
function clearTok(){try{localStorage.removeItem(TOK_KEY)}catch(e){}}
function savedTok(){try{return localStorage.getItem(TOK_KEY)||''}catch(e){return ''}}
function showTab(name,btn){
 document.querySelectorAll('.tab').forEach(function(el){el.classList.remove('on')});
 document.getElementById('tab-'+name).classList.add('on');
 document.querySelectorAll('nav button').forEach(function(b){b.classList.toggle('on',b.dataset.tab===name)});
 document.getElementById('tabTitle').textContent=name.charAt(0).toUpperCase()+name.slice(1);
 window.scrollTo(0,0);
}
async function act(body){
 if(!tok()){alert('Pehle login karein');return null}
 var r=await fetch('/api/panel/action',{method:'POST',headers:{'Content-Type':'application/json','x-panel-token':tok()},body:JSON.stringify(body)});
 var d=await r.json();
 if(!d.ok){if(d.error&&d.error.indexOf('Token ghalat')>=0)clearTok();alert(d.error||'Nahi hua')}
 return d;
}
function msgNum(n){var d=String(n).replace(/[^0-9]/g,'');if(d)window.open('https://wa.me/'+d,'_blank')}
async function blockNum(n){if(confirm(n+' ko block kar dein?')){var d=await act({type:'block',number:n});if(d&&d.ok)alert('Block ho gaya')}}
async function removeNum(n){if(confirm(n+' ka bot remove kar dein?')){var d=await act({type:'remove',number:n});if(d&&d.ok){alert('Remove ho gaya');load()}}}
async function addChannel(){var v=document.getElementById('chlink').value.trim();if(!v)return alert('Channel link likhein');
 var d=await act({type:'addChannel',link:v});if(d&&d.ok){document.getElementById('chlink').value='';alert('Channel add ho gaya');load()}}
async function removeChannel(link){if(confirm('Ye channel list se hata dein?')){var d=await act({type:'removeChannel',link:link});if(d&&d.ok)load()}}
async function addGroup(){var v=document.getElementById('grlink').value.trim();if(!v)return alert('Group link likhein');
 var d=await act({type:'addGroup',link:v});if(d&&d.ok){document.getElementById('grlink').value='';alert('Group add ho gaya');load()}}
async function removeGroup(link){if(confirm('Ye group list se hata dein?')){var d=await act({type:'removeGroup',link:link});if(d&&d.ok)load()}}
async function applyAll(){var d=await act({type:'applyAll'});if(d&&d.ok)alert('Sab connected numbers par chal raha hai, thodi dair mein ho jayega')}
function togglePass(b){var i=document.getElementById('tok');var show=i.type==='password';i.type=show?'text':'password';b.textContent=show?'🙈':'👁️';i.focus()}
async function login(){if(!tok()){document.getElementById('tokmsg').textContent='❌ Password likhein';return}await load(true)}
async function forgetTok(){LOGGED=false;clearTok();document.getElementById('tok').value='';document.getElementById('tokmsg').textContent='';await load()}
function logKind(l){var s=String(l.line||l);if(/error|fail|band ho gaya|❌/i.test(s))return'error';if(/warn|reconnect|closed|⚠/i.test(s))return'warning';if(/ho gaya|success|online|✅/i.test(s))return'success';return'info'}
function renderLogs(){
 var logs=(D&&D.logs)||[];
 var counts={all:logs.length,info:0,success:0,warning:0,error:0};
 logs.forEach(function(l){counts[logKind(l)]++});
 document.getElementById('logChips').innerHTML=['all','info','success','warning','error'].map(function(k){
  return '<button class="chip'+(logFilter===k?' on':'')+'" onclick="logFilter=\\''+k+'\\';renderLogs()">'+k+' · '+counts[k]+'</button> '}).join('');
 var rows=logs.filter(function(l){return logFilter==='all'||logKind(l)===logFilter}).slice().reverse();
 document.getElementById('logs').innerHTML=rows.length?rows.map(function(l){
  var k=logKind(l),cls=k==='warning'?'warn':k==='error'?'err':k==='success'?'okc':'info';
  var time=l.t?new Date(l.t).toTimeString().slice(0,8):'';
  return '<div><span class="t">'+time+'</span> <span class="'+cls+'">'+k.toUpperCase()+'</span><br>'+esc(l.line||l)+'</div><hr style="border-color:rgba(255,255,255,.07)">';
 }).join(''):'Abhi koi log nahi hai';
}
function render(){
 var d=D;if(!d)return;
 var full=!!d.full;
 document.getElementById('loginView').style.display=full?'none':'block';
 document.getElementById('appView').style.display=full?'block':'none';
 document.getElementById('bottomNav').style.display=full?'flex':'none';document.body.classList.toggle('nologin',!full);
 if(!full)return;
 var count=d.pairedCount==null?0:d.pairedCount;
 document.getElementById('status').textContent=d.online?'🟢 Bot Online':'🔴 Bot Offline';
 document.getElementById('count').textContent=count;
 document.getElementById('up').textContent=fmt(d.uptimeSec);
 document.getElementById('rs').textContent=d.restarts;
 document.getElementById('sessCount').textContent=count;
 document.getElementById('ownerLine').textContent='Owner: 𝗔𝗦𝗛𝗨'+(d.owner?' · '+d.owner:'');
 document.getElementById('nums').innerHTML=d.numbers.length?d.numbers.map(function(n){
  return '<div class="numrow"><div class="numdp">📱</div><div class="numinfo"><b>'+esc(n.number)+'</b><br><span class="pill">● connected</span>'+(n.since?'<span class="pill grey">⏱ '+ago(n.since)+'</span>':'')+'</div>'+
  '<div class="numbtns"><button class="small" onclick="msgNum(\\''+n.number+'\\')">💬 Message</button> <button class="small ghost" onclick="blockNum(\\''+n.number+'\\')">🚫 Block</button> <button class="small red" onclick="removeNum(\\''+n.number+'\\')">🗑 Remove</button></div></div>';
 }).join(''):'<p class="mut">Abhi koi number connected nahi hai</p>';
 var sys=d.system||{};
 document.getElementById('sys').innerHTML=['Node '+esc(sys.node||'-'),esc(sys.platform||''),(sys.cpus||'-')+' CPU',
  'RAM free '+(sys.memFreeMB||'-')+' / '+(sys.memTotalMB||'-')+' MB','Heap '+(sys.heapMB||'-')+' MB',
  'Load '+esc(sys.load||'-')].map(function(x){return '<span class="pill grey">'+x+'</span>'}).join('');
 var st=d.settings||{channels:[],groups:[]};
 var channels=st.channels||[],groups=st.groups||[];
 document.getElementById('chCount').textContent=channels.length;
 document.getElementById('chlist').innerHTML=channels.length?channels.map(function(c){
  return '<div class="card" style="margin:10px 0"><div class="flex" style="margin:0">'+dpHtml(c.dp,'👑')+'<div style="flex:1;min-width:0"><b>'+esc(c.name||'Channel')+'</b><br>'+
  (c.link&&c.link.indexOf('http')===0?'<a href="'+esc(c.link)+'" target="_blank">'+esc(c.link)+'</a>':'<span>'+esc(c.link)+'</span>')+
  (c.jid?'<div class="mut">'+esc(c.jid)+'</div>':'<div class="mut">JID abhi nahi mila, Apply to all now dabayein</div>')+
  '<span class="pill">📱 '+count+' numbers</span><span class="pill blue">😍 ~'+count+' reactions / post</span>'+
  '<span class="pill">✓ '+(c.followed||0)+'/'+count+' followed</span></div>'+
  '<button class="small red" onclick="removeChannel(\\''+esc(c.link)+'\\')">🗑</button></div></div>';
 }).join(''):'<p class="mut">Abhi koi channel add nahi hai.</p>';
 document.getElementById('grCount').textContent=groups.length;
 document.getElementById('grlist').innerHTML=groups.length?groups.map(function(g){
  return '<div class="card" style="margin:10px 0"><div class="flex" style="margin:0">'+dpHtml(g.dp,'👥')+'<div style="flex:1;min-width:0"><b>'+esc(g.name||'Group')+'</b><br>'+
  '<a href="'+esc(g.link)+'" target="_blank">'+esc(g.link)+'</a><br>'+
  '<span class="pill">📱 '+count+' numbers</span><span class="pill">✓ '+(g.joined||0)+'/'+count+' joined</span></div>'+
  '<button class="small red" onclick="removeGroup(\\''+esc(g.link)+'\\')">🗑</button></div></div>';
 }).join(''):'<p class="mut">Abhi koi group add nahi hai.</p>';
 document.getElementById('reactInfo').textContent='💡 Abhi '+count+' numbers connected hain, yani har channel post par taqreeban '+count+' reactions.';
 document.getElementById('reactlist').innerHTML=channels.length?channels.map(function(c){
  return '<div class="card" style="margin:10px 0"><div class="flex" style="margin:0">'+dpHtml(c.dp,'👑')+'<div style="flex:1;min-width:0">'+
  '<b>'+esc(c.name||c.jid||c.link)+'</b><br><span class="pill blue">Channel</span> <span style="font-size:22px">❤️ 🔥 😍 👍</span><br>'+
  '<span class="pill">😍 ~'+count+' reactions / post</span></div></div></div>';
 }).join(''):'<p class="mut">Abhi koi channel nahi hai. Channels tab mein channel link lagayein, phir har post par auto react hoga.</p>';
 renderLogs();
 var srv='';
 for(var i=1;i<=10;i++){
  var n=i===1?count:0;
  srv+='<div class="row"><span><span class="dot"></span><b>Server '+(i<10?'0':'')+i+'</b></span><span class="bar"><i style="width:'+Math.min(100,n/25*100)+'%"></i></span><span>'+n+' / 25</span></div>';
 }
 document.getElementById('srvlist').innerHTML=srv;
}
async function load(manual){
 var t=(manual||LOGGED)?tok():'';
 try{
  var r=await fetch('/api/panel'+(t?'?token='+encodeURIComponent(t):''));
  D=await r.json();
 }catch(e){return}
 if(t&&D.full){LOGGED=true;saveTok(t);document.getElementById('tokmsg').textContent=''}
 if(t&&!D.full){LOGGED=false;clearTok();document.getElementById('tokmsg').textContent='❌ Token ghalat hai, ya Railway mein PANEL_TOKEN set nahi hai'}
 render();
}
clearTok();document.getElementById('tok').addEventListener('keydown',function(e){if(e.key==='Enter')login()});
load();
setInterval(function(){if(document.getElementById('autoRef').checked||!D||!D.full)load()},15000);
</script></body></html>
`;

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
  if (url.pathname === '/queen-dp.jpg' || url.pathname === '/favicon.ico' || url.pathname === '/apple-touch-icon.png') {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
    return res.end(QUEEN_DP);
  }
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
    if (!global.__vvDiagCache || Date.now() - global.__vvDiagCacheAt > 3000) {
      try { global.__vvDiagCache = JSON.parse(require('fs').readFileSync(require('path').join(process.cwd(), 'store', 'vv-diag.json'), 'utf8')); } catch (_) { global.__vvDiagCache = null; }
      global.__vvDiagCacheAt = Date.now();
    }
    pub.vv = global.__vvDiagCache;
    pub.vvLogs = logs.filter((l) => /VV|ANTIVV/.test(l.line)).map((l) => l.line).slice(-10);
    pub.tokenSet = !!token; pub.tokenLen = token.length;
    // Sirf env var ke NAAM (value kabhi nahi): token Railway se container
    // tak pohncha ya nahi, is ka saboot.
    pub.envDiag = {
      hasPanelTokenKey: Object.prototype.hasOwnProperty.call(process.env, 'PANEL_TOKEN'),
      panelLikeKeys: Object.keys(process.env).filter((k) => /PANEL|TOKEN/i.test(k)),
      railwayService: process.env.RAILWAY_SERVICE_NAME || null,
      railwayEnv: process.env.RAILWAY_ENVIRONMENT_NAME || null,
    };
    if (full) {
      pub.logs = logs.slice(-150);
      const os = require('os');
      pub.system = {
        node: process.version, platform: os.platform(), cpus: os.cpus().length,
        memFreeMB: Math.round(os.freemem() / 1048576), memTotalMB: Math.round(os.totalmem() / 1048576),
        heapMB: Math.round(process.memoryUsage().heapUsed / 1048576),
        load: os.loadavg().map((x) => x.toFixed(2)).join(' '),
      };
    }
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
