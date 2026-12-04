'use strict';

// Team inbox web app: lists the chats of the three WhatsApp numbers, shows a conversation and lets the team reply
// from their phone. Replies typed here are written by a person, so the bot steps back from that chat.
const crypto = require('node:crypto');
const sharp = require('sharp');
const { INDEX, MANIFEST, SW, ICON_SVG } = require('./app-ui');

const HOUR = 3600 * 1000;
const DAYS = 30;
const attempts = new Map();
const iconCache = new Map();

function secretFor(config) {
  return crypto.createHash('sha256').update(`${config.app.code}|${config.webhookSecret || ''}|ne-app`).digest();
}
function sign(config, ts) {
  return crypto.createHmac('sha256', secretFor(config)).update(String(ts)).digest('hex');
}
function cookieOk(config, header) {
  const m = /(?:^|;\s*)ne_app=(\d+)\.([a-f0-9]{64})/.exec(header || '');
  if (!m) return false;
  const ts = Number(m[1]);
  if (Date.now() - ts > DAYS * 24 * HOUR || ts > Date.now() + 60000) return false;
  const want = Buffer.from(sign(config, ts));
  const got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
function codeOk(config, code) {
  const a = crypto.createHash('sha256').update(String(code || '')).digest();
  const b = crypto.createHash('sha256').update(config.app.code).digest();
  return crypto.timingSafeEqual(a, b);
}
function ipOf(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}
function tooMany(req) {
  const ip = ipOf(req);
  const now = Date.now();
  const a = attempts.get(ip) || { n: 0, t: now };
  if (now - a.t > 10 * 60000) { a.n = 0; a.t = now; }
  a.n += 1;
  attempts.set(ip, a);
  return a.n > 8;
}
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}
function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

/**
 * @param {{config:object, state:object, clients:{main:object, gifting?:object, pay?:object}, log?:Function}} ctx
 * @returns {Promise<boolean>} true when the request was handled
 */
async function handleApp(req, res, ctx) {
  const { config, state, clients } = ctx;
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (!(p === '/app' || p.startsWith('/app/'))) return false;
  if (!config.app) { res.writeHead(404); res.end('not found'); return true; }

  const send = (code, type, body, extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }); res.end(body); };
  const json = (code, obj, extra) => send(code, 'application/json', JSON.stringify(obj), extra);

  if (req.method === 'GET' && (p === '/app' || p === '/app/')) return send(200, 'text/html; charset=utf-8', INDEX, { 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" }), true;
  if (req.method === 'GET' && p === '/app/manifest.webmanifest') return send(200, 'application/manifest+json', MANIFEST, { 'cache-control': 'public, max-age=3600' }), true;
  if (req.method === 'GET' && p === '/app/sw.js') return send(200, 'application/javascript', SW, { 'service-worker-allowed': '/app' }), true;
  const icon = /^\/app\/icon-(192|512)\.png$/.exec(p);
  if (req.method === 'GET' && icon) {
    const size = Number(icon[1]);
    if (!iconCache.has(size)) iconCache.set(size, await sharp(Buffer.from(ICON_SVG(size))).png().toBuffer());
    return send(200, 'image/png', iconCache.get(size), { 'cache-control': 'public, max-age=86400' }), true;
  }

  if (req.method === 'POST' && p === '/app/api/login') {
    if (!sameOrigin(req)) return json(403, { ok: false, error: 'Not allowed' }), true;
    if (tooMany(req)) return json(429, { ok: false, error: 'Too many tries, please wait a few minutes' }), true;
    let body;
    try { body = await readJson(req); } catch { return json(400, { ok: false, error: 'Bad request' }), true; }
    if (!codeOk(config, body.code)) return json(401, { ok: false, error: 'Wrong code' }), true;
    const ts = Date.now();
    return json(200, { ok: true }, { 'set-cookie': `ne_app=${ts}.${sign(config, ts)}; Path=/app; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Strict` }), true;
  }

  if (!p.startsWith('/app/api/')) { res.writeHead(404); res.end('not found'); return true; }
  if (!cookieOk(config, req.headers.cookie)) return json(401, { ok: false, error: 'Please log in' }), true;

  const line = url.searchParams.get('line') || '';
  const clientFor = (l) => (l === 'main' ? clients.main : l === 'gifting' ? clients.gifting : l === 'pay' ? clients.pay : null);

  try {
    if (req.method === 'GET' && p === '/app/api/chats') {
      const c = clientFor(line);
      if (!c) return json(404, { ok: false, error: 'This number is not set up' }), true;
      const chats = (await c.listChats(80))
        .filter((x) => x && x.id && x.id !== '0@c.us' && !/status@/.test(x.id))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
        .map((x) => ({ id: x.id, name: x.name || String(x.id).split('@')[0], unread: Number(x.unreadCount) || 0, ts: x.timestamp || 0 }));
      return json(200, { ok: true, chats }), true;
    }
    if (req.method === 'GET' && p === '/app/api/messages') {
      const c = clientFor(line);
      const chat = url.searchParams.get('chat') || '';
      if (!c || !chat) return json(400, { ok: false, error: 'Missing chat' }), true;
      const msgs = (await c.history(chat, 60)).map((m) => ({ id: m.id, fromMe: Boolean(m.fromMe), type: m.type || 'chat', body: typeof m.body === 'string' && m.type !== 'image' ? m.body : (m.caption || (m.type === 'image' && typeof m.body === 'string' && m.body.length < 400 && !/^[A-Za-z0-9+/=]{200,}$/.test(m.body) ? m.body : '')), ts: m.timestamp || 0 }));
      return json(200, { ok: true, messages: msgs }), true;
    }
    if (req.method === 'GET' && p === '/app/api/media') {
      const c = clientFor(line);
      const chat = url.searchParams.get('chat') || '';
      const id = url.searchParams.get('id') || '';
      if (!c || !chat || !id) { res.writeHead(400); res.end('bad request'); return true; }
      const buf = await c.media(chat, id);
      if (!buf) { res.writeHead(404); res.end('gone'); return true; }
      const type = buf[0] === 0x89 ? 'image/png' : buf.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : 'image/jpeg';
      return send(200, type, buf, { 'cache-control': 'private, max-age=3600' }), true;
    }
    if (req.method === 'POST' && p === '/app/api/send') {
      if (!sameOrigin(req)) return json(403, { ok: false, error: 'Not allowed' }), true;
      const body = await readJson(req);
      const c = clientFor(body.line);
      const text = String(body.text || '').trim().slice(0, 3500);
      if (!c || !body.chat || !text) return json(400, { ok: false, error: 'Nothing to send' }), true;
      await c.sendText(String(body.chat), text);
      // a person is writing in this chat now, so the bot stays out of it
      state.startHandoff(String(body.chat), config.limits.handoffHours * HOUR, Date.now());
      state.bump('app_replies', Date.now());
      return json(200, { ok: true }), true;
    }
  } catch (e) {
    (ctx.log || (() => {}))(`[app] ${req.method} ${p} failed: ${e.message}`);
    return json(502, { ok: false, error: 'WhatsApp did not answer, please try again' }), true;
  }
  res.writeHead(404); res.end('not found');
  return true;
}

module.exports = { handleApp, cookieOk, sign };
