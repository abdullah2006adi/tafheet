/* الخادم الوسيط للعبة «تفحيط الأسئلة» في الأونلاين (البند 42)
   ------------------------------------------------------------------
   في اللعبة الكبيرة (من 16 لاعباً) يتصل كل جهاز بهذا الخادم اتصالاً واحداً بدل 29 اتصالاً بزملائه: يرسل تقرير سيارته مرة، فيوزعه الخادم على من يحتاجه.
   لا يحفظ شيئاً ولا يفهم ما يمرّ به: يقرأ من الرسالة إلى من تذهب، ويضع عليها رقم مرسلها.

   الدخول: wss://…/r/<رقم اللعبة> برمز دخول المنصة (Firebase) في Sec-WebSocket-Protocol: «tf1, <الرمز>»، فلا يظهر الرمز في عنوان ولا سجل. الخادم يتحقق من توقيع
   الرمز ومن أنه لمشروع المنصة، ومن أن الصفحة صفحتها، ومعرّف اللاعب يؤخذ من الرمز لا من كلام الصفحة.

   نصوص الخادم إلى الصفحة: {k:'hi', i رقمك, L:[[رقم, معرّف]…]} عند الدخول · {k:'in', i, u} دخل لاعب · {k:'out', i, u} خرج.
   الصفحة إلى الخادم (بايتات): [0] النوع (1 تقرير مختصر، 2 تقرير كامل، 3 صوت) · [1..8] إلى من: بتّ لكل رقم لاعب (64) · ثم الرسالة كما هي.
   الخادم إلى الصفحة (بايتات): [0] النوع · [1] رقم المرسل · ثم الرسالة كما هي.
   «?» يُردّ عليه «!» (قياس التأخير، ومعرفة أن الاتصال حي) ولا يوقظ الخادم. */
import { DurableObject } from 'cloudflare:workers';

const MAX = 40;      /* أكثر من يدخل لعبة واحدة */
const RATE = 45;     /* أكثر رسائل جهاز واحد في الثانية: ما زاد يُهمل، ومن أغرق الخادم أُغلق اتصاله */
const BIG = 16384;   /* أكبر رسالة */

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.P = new Map(); this.W = new Map();          /* رقم ← لاعب · اتصال ← لاعب */
    for (const ws of ctx.getWebSockets()) { const a = ws.deserializeAttachment(); if (a) this.put(a.i, a.u, ws, a.c); }
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('?', '!'));
  }
  put(i, u, ws, c) { const p = { i, u, ws, c, n: 0, t: 0 }; this.P.set(i, p); this.W.set(ws, p); return p; }                    /* c: رقم الاتصال نفسه، فلا يختلط اتصال قديم لصاحبه بالجديد */
  who(ws) { let p = this.W.get(ws); if (!p) { const a = ws.deserializeAttachment(); p = a && this.P.get(a.i); if (p && p.c === a.c) this.W.set(ws, p); else p = null; } return p; }
  say(o, but) { const t = JSON.stringify(o); for (const [i, q] of this.P) if (i !== but) try { q.ws.send(t); } catch (e) {} }
  drop(p, code, why) { if (this.P.get(p.i) !== p) return; this.P.delete(p.i); this.W.delete(p.ws); try { p.ws.close(code || 1000, why || ''); } catch (e) {} this.say({ k: 'out', i: p.i, u: p.u }); }

  async fetch(req) {
    const u = req.headers.get('x-uid'); if (!u) return new Response('uid', { status: 400 });
    for (const p of [...this.P.values()]) if (p.u === u) this.drop(p, 4001, 'again');   /* دخل من جديد (عاد من انقطاع مثلاً): اتصاله القديم يُغلق */
    let i = 0; while (this.P.has(i)) i++; if (i >= MAX) return new Response('full', { status: 503 });
    const [a, b] = Object.values(new WebSocketPair());
    const c = crypto.randomUUID(); this.ctx.acceptWebSocket(b); b.serializeAttachment({ i, u, c }); this.put(i, u, b, c);
    b.send(JSON.stringify({ k: 'hi', i, L: [...this.P.values()].map(p => [p.i, p.u]) })); this.say({ k: 'in', i, u }, i);
    return new Response(null, { status: 101, webSocket: a, headers: { 'Sec-WebSocket-Protocol': 'tf1' } });
  }
  webSocketMessage(ws, m) {
    if (typeof m === 'string') return; const p = this.who(ws); if (!p) return;
    const now = Date.now(); if (now - p.t >= 1000) { p.t = now; p.n = 0; }
    if (++p.n > RATE) { if (p.n > RATE * 5) this.drop(p, 4008, 'rate'); return; }
    const n = m.byteLength; if (n < 10 || n > BIG) return;
    const d = new DataView(m), lo = d.getUint32(1, true), hi = d.getUint32(5, true), out = new Uint8Array(n - 7);
    out[0] = d.getUint8(0); out[1] = p.i; out.set(new Uint8Array(m, 9), 2);
    for (const [i, q] of this.P) if (i !== p.i && ((i < 32 ? lo >>> i : hi >>> (i - 32)) & 1)) try { q.ws.send(out); } catch (e) {}
  }
  webSocketClose(ws) { const p = this.who(ws); if (p) this.drop(p); else try { ws.close(); } catch (e) {} }
  webSocketError(ws) { const p = this.who(ws); if (p) this.drop(p, 1011); }
}

/* ---- رمز دخول المنصة: توقيع Google، ومشروعنا، ولم تنتهِ مدته ---- */
const KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), part = s => JSON.parse(new TextDecoder().decode(b64(s)));
const keys = new Map();
async function keyOf(kid, env) {
  if (!keys.has(kid)) { const r = await fetch(env.KEYS || KEYS, { cf: { cacheTtl: 3600, cacheEverything: true } }); if (!r.ok) return null; keys.clear();
    for (const k of (await r.json()).keys || []) keys.set(k.kid, await crypto.subtle.importKey('jwk', k, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])); }
  return keys.get(kid) || null;
}
async function uidOf(t, env) {
  try {
    const [h, p, s] = t.split('.'), b = part(p), u = b.sub || b.user_id; if (!u || !/^[\w:-]{1,128}$/.test(u)) return null; if (env.TEST === '1') return u;   /* التجربة على جهاز المطوّر فقط */
    const a = part(h), now = Date.now() / 1000; if (a.alg !== 'RS256' || b.aud !== env.PROJECT || b.iss !== 'https://securetoken.google.com/' + env.PROJECT || !(b.exp > now) || b.iat > now + 300) return null;
    const k = await keyOf(a.kid, env); return k && await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, b64(s), new TextEncoder().encode(h + '.' + p)) ? u : null;
  } catch (e) { return null; }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), H = { 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' }, no = (s, t) => new Response(t, { status: s, headers: H });
    if (url.pathname === '/') return no(200, 'tafheet-relay 1');
    const m = /^\/r\/([\w-]{3,60})$/.exec(url.pathname); if (!m) return no(404, 'not found');
    if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return no(426, 'websocket only');
    if (env.TEST !== '1' && !String(env.ORIGINS || '').split(',').includes(req.headers.get('Origin') || '')) return no(403, 'origin');
    const [v, t] = (req.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(x => x.trim()), u = v === 'tf1' && t ? await uidOf(t, env) : null; if (!u) return no(401, 'token');
    const h = new Headers(req.headers); h.set('x-uid', u); h.delete('Sec-WebSocket-Protocol');
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(new Request(req.url, { headers: h }));
  }
};
