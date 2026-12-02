'use strict';

// WhatsApp Cloud API (Meta) channel for the second business number (the one that used to sit in Zoho Books).
// Incoming messages arrive on a webhook and are turned into the same events the OpenWA channel produces,
// so every rule (tracking, bills, requirement questions, leads) works the same on this number.
const crypto = require('node:crypto');

function verifyMetaSignature(rawBody, header, appSecret) {
  if (!appSecret || !header || !String(header).startsWith('sha256=')) return false;
  const want = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const got = String(header).slice(7);
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

function createCloudClient({ token, phoneNumberId, apiVersion = 'v21.0', fetchImpl = fetch, timeoutMs = 20000 }) {
  const base = `https://graph.facebook.com/${apiVersion}`;
  const toNumber = (chatId) => String(chatId).replace(/@.*$/, '').replace(/\D/g, '');
  const headers = { authorization: `Bearer ${token}` };

  async function post(path, body, extra = {}) {
    const res = await fetchImpl(`${base}/${path}`, {
      method: 'POST',
      headers: body instanceof FormData ? headers : { ...headers, 'content-type': 'application/json' },
      body: body instanceof FormData ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(extra.timeoutMs || timeoutMs),
    });
    if (!res.ok) {
      const err = new Error(`Cloud API HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json().catch(() => ({}));
  }

  async function sendText(chatId, text) {
    const d = await post(`${phoneNumberId}/messages`, {
      messaging_product: 'whatsapp', to: toNumber(chatId), type: 'text', text: { body: String(text).slice(0, 4000), preview_url: true },
    });
    return { messageId: (d.messages && d.messages[0] && d.messages[0].id) || null };
  }

  async function sendDocument(chatId, base64, caption, filename = 'invoice.pdf') {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'application/pdf');
    form.append('file', new Blob([Buffer.from(base64, 'base64')], { type: 'application/pdf' }), filename);
    const up = await post(`${phoneNumberId}/media`, form, { timeoutMs: 60000 });
    const d = await post(`${phoneNumberId}/messages`, {
      messaging_product: 'whatsapp', to: toNumber(chatId), type: 'document',
      document: { id: up.id, filename, caption: caption ? String(caption).slice(0, 1000) : undefined },
    });
    return { messageId: (d.messages && d.messages[0] && d.messages[0].id) || null };
  }

  /** Blue ticks plus the typing dots, so the customer sees someone is on it. Never throws. */
  async function markRead(messageId) {
    try {
      await post(`${phoneNumberId}/messages`, { messaging_product: 'whatsapp', status: 'read', message_id: messageId, typing_indicator: { type: 'text' } });
    } catch { /* cosmetic only */ }
  }

  return { sendText, sendDocument, markRead };
}

const TYPE = { text: 'chat', image: 'image', video: 'image', sticker: 'image', audio: 'ptt', document: 'document' };

/** Meta webhook body -> list of {event:'message.received', ...} payloads for handleEvent. */
function toEvents(body) {
  const out = [];
  for (const entry of (body && body.entry) || []) {
    for (const ch of entry.changes || []) {
      const v = ch.value || {};
      for (const m of v.messages || []) {
        let text = '';
        let type = TYPE[m.type] || 'chat';
        if (m.type === 'text') text = (m.text && m.text.body) || '';
        else if (m.type === 'interactive') {
          const i = m.interactive || {};
          text = (i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title) || '';
          type = 'chat';
        } else if (m.type === 'button') { text = (m.button && m.button.text) || ''; type = 'chat'; }
        else if (m[m.type] && m[m.type].caption) text = m[m.type].caption;
        out.push({
          event: 'message.received',
          idempotencyKey: `cloud-${m.id}`,
          data: { id: m.id, from: `${m.from}@c.us`, body: text, type, isGroup: false, kind: 'chat' },
          cloudMessageId: m.id,
        });
      }
    }
  }
  return out;
}

/** Customers are answered through the Cloud API; alerts to our own staff keep going out through the OpenWA number. */
function facade({ cloud, openwa, config }) {
  const staff = new Set([config.staffChat, ...(config.ownerPhones || []).map((p) => `${String(p).replace(/\D/g, '')}@c.us`)].filter(Boolean));
  return {
    sendText: (chat, text) => (staff.has(chat) ? openwa.sendText(chat, text) : cloud.sendText(chat, text)),
    sendDocument: (chat, b64, caption, filename) => cloud.sendDocument(chat, b64, caption, filename),
    sendImage: undefined,
    listChats: cloud.listChats ? (n) => cloud.listChats(n) : undefined,
    history: cloud.history ? (c, n) => cloud.history(c, n) : undefined,
    media: cloud.media ? (c, m) => cloud.media(c, m) : undefined,
  };
}

module.exports = { verifyMetaSignature, createCloudClient, toEvents, facade };
