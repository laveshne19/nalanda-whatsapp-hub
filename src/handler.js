'use strict';
const { readMedia } = require('./readmedia');
const catalogue = require('./catalogue');
const { pickVariant: v2 } = require('./humanize');
const { classify, extractOrderNumber, phoneFromText } = require('./intents');
const brands = require('./brands');
const { T, orderStatus, staffNote, leadNew, leadAlert } = require('./templates');
const { lookupOrder, findOrderByCustomerPhone, findRecentOrderByPhone, phoneKey } = require('./shopify');
const leads = require('./leads');
const qualify = require('./qualify');
const gifting = require('./gifting');
const { via } = require('./channels');
const relay = require('./relay');
const SITE_RX = /giftingsolutions\.in|corporategiftingindia\.co/i;
const siteOf = (deps, chatId) => (deps.state.data.giftSite && deps.state.data.giftSite[chatId]) || (deps.line === 'gifting2' ? 'giftingsolutions.in' : '');
const chatModule = (deps) => (deps.channel === 'gifting' ? gifting : qualify);
const { buildInvoicePdf } = require('./invoice');
const { buildReport, leadsText } = require('./report');
const { notifyStaff, sendDirect } = require('./notify');
const { alertStaff, isBulky } = require('./alerts');
const dealers = require('./dealers');
const directory = require('./directory');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const SHIPPED = new Set(['FULFILLED', 'PARTIALLY_FULFILLED']);
const YES = /^\s*(yes|y|yeah|yep|confirm(ed)?|haan|han|ha)\s*[.!]?\s*$/i;
const NO = /^\s*(no|n|nope|nahi|nahin|keep it)\s*[.!]?\s*$/i;

function senderOf(data) {
  const chatId = data.chatId || data.from;
  const raw = data.senderPhone || (/@c\.us$/.test(chatId || '') ? chatId.split('@')[0] : '');
  return { chatId, phone: phoneKey(raw) ? raw : '' };
}

function maskPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  return d ? `***${d.slice(-4)}` : 'unknown';
}

// Messages written by machines (brand support tickets, OTPs, courier alerts, bank scams). The bot never answers these.
const AUTOMATED = [
  /^\s*dear\s+(customer|user|sir|madam)\b/i,
  /\bservice\s+ticket\b/i,
  /\b(otp|one[- ]time\s+password)\b/i,
  /\brider\s+has\s+(picked|delivered)\b/i,
  // courier and logistics notices (pickup scheduled, rider on the way), payment app receipts, profile report mails
  /\b(pickup|pick-up)\s+(is\s+)?(scheduled|booked|confirmed)\b|\bkeep\s+your\s+shipment\s+ready\b|\brider\b[^.\n]{0,60}\b(out\s+for\s+pickup|will\s+reach\s+you)\b|\bshipments?\s+(is|are)?\s*packed\s+and\s+ready\b/i,
  /\bmoney\s+sent\b|\bupgrade\s+to\s+the\s+paytm\b|\bpaid\s+successfully\b|\bwe\s+checked\s+your\s+google\s+profile\b/i,
  /\b(udgam|rbi)\b/i,
  // Another business pitching its own products to us (suppliers, brands, agencies) is not a customer.
  /\b(we are|we're|this is|i am|i'm)\b[^.\n]{0,60}\b(brand|manufacturer|supplier|agency|company|startup|exporter|vendor)\b/i,
  /\bour\s+(\w+\s+){0,2}(range|collection|catalogue|catalog)\s+(covers|includes|has|offers|consists)\b/i,
];
// Another company's chatbot (JioMart, banks, apps) answering with its own menu or promotion. Once a number does this, the bot stays
// out of that chat for good, otherwise the two machines keep answering each other.
const BOT_MENU = [
  /\bgreat\s+to\s+have\s+you\s+here\b|\bhere.?s\s+what.?s\s+waiting\s+for\s+you\b/i,
  /\bpick\s+a\s+topic\b|\btyping\s+a\s+number\s+below\b|\bback\s+to\s+main\s+menu\b|\bmain\s+menu\b[\s\S]{0,40}\b\d\.\s/i,
  /\bopted\s+out\s+from\s+receiving\b|\bre-?subscribe\s+to\s+notifications\b|\bto\s+(stop|unsubscribe)\b[^.\n]{0,40}\b(reply|type|send)\b|\b(reply|type|send)\s+stop\b/i,
  /\bit\s+seems\s+like\s+you.?re\s+looking\s+for\b|\bjiomart\b|\bthis\s+is\s+an?\s+(automated|auto[- ]generated)\b|\bdo\s+not\s+reply\s+to\s+this\b/i,
];
const looksBotMenu = (body) => BOT_MENU.some((re) => re.test(String(body || '')));
function looksAutomated(body) {
  const t = String(body || '');
  return t.length > 800 || looksBotMenu(t) || AUTOMATED.some((re) => re.test(t));
}

const isOwner = (config, phone) =>
  Boolean(config.staffChat && phone && phoneKey(config.staffChat.split('@')[0]) === phoneKey(phone));

/**
 * Handle one verified OpenWA webhook payload. Never throws for bad input.
 * deps: { state, openwa, config, fetchImpl?, log?, now? }
 */
async function handleEvent(payload, deps) {
  const { state, config } = deps;
  const now = deps.now ? deps.now() : Date.now();
  const log = deps.log || (() => {});
  const data = (payload && payload.data) || {};

  // A person replying from the phone pauses the bot for that chat. Our own messages are told apart
  // by id and by the words we sent, so the bot never mistakes itself for a person.
  if (payload.event === 'message.sent') {
    const chat = data.chatId || data.to;
    const ours = (data.id && state.isBotMessage(data.id)) || state.wasBotText(chat, data.body, now);
    if (config.staffReplyPauses && chat && !data.isGroup && data.kind !== 'group' && !ours) {
      state.startHandoff(chat, config.limits.handoffHours * HOUR, now);
      state.data.humanReplied = state.data.humanReplied || {};
      state.data.humanReplied[chat] = now;
      state._save();
      state.bump('staff_replies', now);
      return { action: 'handoff_by_staff' };
    }
    return { action: 'ignored' };
  }
  if (payload.event === 'message.ack') {
    if (deps.channel === 'gifting' && deps.line !== 'gifting2') dealers.noteAck(state, data, now);
    return { action: 'ignored' };
  }
  if (payload.event !== 'message.received') return { action: 'ignored' };

  if (data.isGroup || data.isStatusBroadcast || data.fromMe || !data.from) return { action: 'ignored' };
  if (payload.idempotencyKey && state.seen(payload.idempotencyKey)) return { action: 'duplicate' };

  const { chatId, phone } = senderOf(data);
  const body = typeof data.body === 'string' ? data.body : '';
  state.bump('in', now);
  state.noteChat(chatId, now);
  if (deps.channel === 'gifting') {
    const sm = body.match(SITE_RX);
    if (sm) {
      state.data.giftSite = state.data.giftSite || {};
      state.data.giftSite[chatId] = sm[0].toLowerCase();
      state._save();
    }
  }

  // The owner or team swipes to reply to a lead alert: what they type goes to that customer, from the number they wrote to.
  if (isOwner(config, phone) && data.quotedMessage && data.quotedMessage.body) {
    const out = await relayReply(data, body, deps, chatId, now);
    if (out) return out;
  }

  // The owner can ask the bot for numbers. Anything else the owner types is handled like a customer message.
  if (isOwner(config, phone)) {
    const out = await ownerCommand(body, deps, chatId, now);
    if (out) return out;
  }

  // a number we have decided is another company's chatbot, or a chat that started ping-ponging: no answers, no alerts
  const mutedUntil = state.data.muted && state.data.muted[chatId];
  if (mutedUntil && mutedUntil > now) {
    state.bump('automated', now);
    return { action: 'ignored_muted' };
  }
  // business templates and buttons arrive as an "unknown" message with no text: that is never a customer typing to us
  if (data.type === 'unknown' && !body.trim()) {
    state.bump('automated', now);
    return { action: 'ignored_unsupported' };
  }
  // the same longer message three times within half an hour is a machine, not a person
  if (body.trim().length >= 12) {
    const key = body.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
    state.data.lastIn = state.data.lastIn || {};
    const seen = (state.data.lastIn[chatId] || []).filter((x) => now - x.at < 30 * 60000);
    seen.push({ key, at: now });
    state.data.lastIn[chatId] = seen.slice(-6);
    if (seen.filter((x) => x.key === key).length >= 3) {
      state.data.muted = state.data.muted || {};
      state.data.muted[chatId] = now + 12 * HOUR;
      state._save();
      state.bump('automated', now);
      return { action: 'ignored_automated' };
    }
  }
  if (looksAutomated(body)) {
    state.bump('automated', now);
    if (looksBotMenu(body)) {
      state.data.muted = state.data.muted || {};
      state.data.muted[chatId] = now + 30 * 24 * HOUR;
      state._save();
    }
    return { action: 'ignored_automated' };
  }

  // a dealer we sent the rate list to: YES gets the list, STOP is honoured, the rest goes to the owner (never the gifting questions)
  if (deps.channel === 'gifting' && deps.line !== 'gifting2' && state.data.dealers && state.data.dealers[chatId]) {
    const out = await dealers.handleReply({ deps, chatId, phone, body, data, now });
    if (out) return out;
  }

  // a person is already talking to this customer: stay out of it, whatever they send
  if (state.handoffActive(chatId, now)) {
    await forwardFollowUp(deps, chatId, phone, body, data, now);
    return { action: 'human_handling' };
  }

  // The gifting number is also the team's own number for suppliers, dealers and regular customers.
  // Only people who write to it for the first time are answered by the bot.
  if (deps.channel === 'gifting' && (await isKnownContact(deps, chatId, now))) return { action: 'known_contact' };

  const textual = !data.type || data.type === 'chat' || data.type === 'text';
  if (textual && body.trim() && /^[\s?!.,]+$/.test(body)) {
    state.bump('silent', now); // "?" on its own: they are waiting for the answer to the last thing, not asking something new
    return { action: 'silent' };
  }
  if (!textual && !body) {
    // pictures, voice notes and documents: read what is in them first, then carry on as if the customer had typed it
    const seen = await readIncoming(deps, chatId, data);
    // a picture from someone who just wrote about an order or a problem is proof for that, not a new product enquiry
    const lastI = state.data.lastIntent && state.data.lastIntent[chatId];
    if (lastI && now - lastI.at < 24 * HOUR && ['support', 'human', 'cancel', 'tracking', 'invoice', 'order_status'].includes(lastI.intent) && !/(ptt|audio|voice)/.test(data.type || '')) {
      const label = seen.text ? (seen.kind === 'photo' ? `looks like: ${seen.text}` : `it says: ${seen.text.replace(/\s+/g, ' ').slice(0, 250)}`) : 'no readable text';
      return reply(deps, chatId, T.proofReceived(chatId), 'proof', now, {
        handoff: { kind: `Photo or file for their ${lastI.intent} message (${label})`, phone, body: lastI.body || '' },
        startHandoff: true,
      });
    }
    // a picture or file of our own invoice or letterhead, or anything from a party we already know, is not a new enquiry
    const known = directory.lookup(state, phone);
    if (OUR_PAPER.test(seen.text || '') || (known && !PRODUCT_TEXT(seen.text))) {
      const what = OUR_PAPER.test(seen.text || '') ? 'a copy of one of our own bills or papers' : 'a picture or file';
      const peek = seen.text ? ` (it says: ${seen.text.replace(/\s+/g, ' ').slice(0, 160)})` : '';
      return passToTeam({ deps, chatId, phone, body: seen.text || '', now, who: known && known.n, kind: `Sent ${what}${peek}`, lang: 'hi' });
    }
    // Papers that are not about a product (rent agreement, ID, bank slip...): no quiz and no reply, the owner gets one note.
    const openQ = state.peekPending(chatId, now);
    if ((seen.text ? !PRODUCT_TEXT(seen.text) : data.type === 'document') && !(openQ && openQ.kind === 'qualify')) {
      state.bump('silent', now);
      const peek = seen.text ? ` (it says: ${seen.text.replace(/\s+/g, ' ').slice(0, 160)})` : '';
      await alertStaff(deps, staffNote(`Sent a ${data.type === 'document' ? 'file' : 'picture'} that is not about a product, I did not reply${peek}`, `+${phone || 'unknown'}`, seen.text || '') + via(deps, chatId), { kind: 'Sent a file, no reply' });
      return { action: 'silent_nonproduct_media' };
    }
    if (seen.text) {
      const openP = state.peekPending(chatId, now);
      const kindP =/^(document)$/.test(data.type || '') ? 'document' : 'picture';
      const label = seen.kind === 'photo' ? `(photo: ${seen.text})` : seen.text;
      if (openP && openP.kind === 'qualify') return continuePending({ deps, pending: openP, chatId, phone, body: seen.text, intent: 'qualify', now });
      if (!openP) return startQualify({ deps, chatId, phone, body: seen.text, source: kindP, now, note: `Customer sent a ${kindP}, it says: ${label.slice(0, 200)}`, shown: label });
    }
    // pictures, voice notes and documents: ask what they need in a human way, once
    const open = state.peekPending(chatId, now);
    if (open && open.kind === 'qualify') {
      open.meta.pics = (open.meta.pics || 1) + 1;
      state.setPending(chatId, 'qualify', 24 * HOUR, now, open.meta);
      return { action: 'qualify_more_media' };
    }
    const kind = /^(ptt|audio|voice)$/.test(data.type || '') ? 'voice' : /^(document)$/.test(data.type || '') ? 'document' : 'picture';
    return startQualify({ deps, chatId, phone, body: '', source: kind, now, note: `Customer sent a ${kind === 'picture' ? 'picture' : kind === 'voice' ? 'voice note' : 'file'}` });
  }

  const { intent, orderNumber } = classify(body);
  if (['support', 'human', 'cancel', 'tracking', 'invoice', 'order_status'].includes(intent)) {
    state.data.lastIntent = state.data.lastIntent || {};
    state.data.lastIntent[chatId] = { intent, at: now, body: body.slice(0, 200) };
    state._save();
  }

  if (intent === 'opt_out') {
    state.setOptOut(chatId, true);
    return reply(deps, chatId, T.optOut(), intent, now);
  }
  if (intent === 'opt_in') {
    state.setOptOut(chatId, false);
    return reply(deps, chatId, T.optIn(), intent, now);
  }

  const pending = state.peekPending(chatId, now);
  if (pending) {
    const r = await continuePending({ deps, pending, chatId, phone, body, intent, now });
    if (r) return r;
  }

  // Website enquiry in progress, or the customer arrived by tapping the website chat button.
  const ref = leads.findRef(body);
  if (ref) {
    const lead = state.getLead(ref);
    if (lead) return handleLeadArrival({ deps, lead, chatId, now });
  }
  if (!ref && /\b(enquir|inquir|quote|quotation|requested)/i.test(body)) {
    const lead = state.unstartedLeadFor(phoneKey(phone), now);
    if (lead) return handleLeadArrival({ deps, lead, chatId, now });
  }
  if (!['tracking', 'cancel', 'human'].includes(intent)) {
    const lead = state.collectingLeadFor(chatId, phoneKey(phone));
    if (lead) return handleLeadReply({ deps, lead, chatId, body, intent, now });
  }

  if (deps.channel !== 'gifting' && !orderNumber && !['tracking', 'cancel', 'human', 'invoice', 'support', 'status'].includes(intent) && catalogue.asks(body)) {
    return startCatalogue({ deps, chatId, phone, body, now });
  }

  if (deps.channel !== 'gifting' && intent === 'unknown' && /\b(moq|minimum|rates?|prices?|pricing|discount)\b/i.test(body)) {
    return startQualify({ deps, chatId, phone, body, source: 'text', now });
  }

  if (deps.channel === 'gifting') {
    const bare = body.replace(new RegExp(SITE_RX.source, 'gi'), '').replace(/\b(hi+|hello+|hey+|hlo+|i|am|is|was|message|messaging|msg|writing|contact|contacting|enquiry|inquiry|enquire|from|via|on|your|the|website|site|through|visiting|visited|came|here|sir|team|ji|namaste)\b|[^a-z0-9]+/gi, '');
    if (intent === 'menu' || (body.trim() && !bare)) return reply(deps, chatId, gifting.greeting(chatId, body), 'menu', now);
    const asksGift =
      ['order', 'need', 'bulk'].includes(intent) ||
      (intent === 'invoice' && !orderNumber) ||
      (intent === 'unknown' && PRODUCT_TEXT(body));
    if (asksGift) return startQualify({ deps, chatId, phone, body, source: 'text', now });
    // a few words that are not about anything we sell ("share Rapido details", "send me his number"): never run the product questions, hand it to the team
    if (intent === 'unknown' && body.trim().split(/\s+/).length >= 3) {
      const known = directory.lookup(state, phone);
      // the plain rules cannot place it: let the reader take a look. It only sorts the message, our own wording does the replying.
      const seen = deps.llm ? await deps.llm.read(body) : null;
      if (seen) state.bump('llm_read', now);
      if (seen && seen.kind === 'product_enquiry') return startQualify({ deps, chatId, phone, body, source: 'text', now });
      if (seen && seen.kind === 'chitchat') {
        state.bump('silent', now);
        return { action: 'silent' };
      }
      return passToTeam({ deps, chatId, phone, body, now, who: known && known.n, kind: 'Message I could not place (not about a product)', lang: seen ? seen.lang : dealers.langOf(body) });
    }
  }

  switch (intent) {
    case 'menu':
      return reply(deps, chatId, T.menu(chatId), intent, now);
    case 'order':
    case 'need':
      return startQualify({ deps, chatId, phone, body, source: 'text', now });
    case 'bulk':
      state.setPending(chatId, 'bulk_details', 24 * HOUR, now);
      state.bump('bulk', now);
      return reply(deps, chatId, T.bulkAsk(config.wholesaleContact), intent, now, {
        handoff: { kind: 'Bulk or wholesale enquiry', phone, body },
      });
    case 'human':
      return reply(deps, chatId, T.human(config.businessHours, chatId), intent, now, {
        handoff: { kind: 'Needs a person', phone, body },
        startHandoff: true,
      });
    case 'support': {
      // one message: we pass it on and someone will call, plus the brand's own service route (or ask which brand)
      const brand = brands.find(`${body} ${(state.data.lastBrandHint && state.data.lastBrandHint[chatId]) || ''}`);
      if (brand) {
        return reply(deps, chatId, `${T.supportNote(chatId)} ${brands.line(brand)}`, intent, now, {
          handoff: { kind: `Support or return request (${brand.name})`, phone, body },
          startHandoff: true,
        });
      }
      state.setPending(chatId, 'support_brand', 24 * HOUR, now, { first: body.slice(0, 200) });
      return reply(deps, chatId, `${T.supportNote(chatId)} ${brands.ASK}`, intent, now, {
        handoff: { kind: 'Support or return request (brand not known yet)', phone, body },
      });
    }
    case 'cancel':
      return handleCancel({ deps, chatId, phone, body, orderNumber, now });
    case 'order_status':
      return handleOrderStatus({ deps, chatId, phone, body, orderNumber, now });
    case 'invoice':
      return handleInvoice({ deps, chatId, phone, body, orderNumber, now });
    case 'tracking':
      return handleTracking({ deps, chatId, phone, body, orderNumber, now });
    default:
      // Not understood: say nothing. This number is also used for suppliers, dealers and staff chats,
      // so a guess would be worse than silence. The daily report counts these for your team.
      state.bump('silent', now);
      return { action: 'silent' };
  }
}

// ---------------------------------------------------------------- owner commands

async function ownerCommand(body, deps, chatId, now) {
  const { state, config } = deps;
  const t = body.trim().toLowerCase();
  let text = null;
  if (t === 'report') text = buildReport(state, config, now);
  else if (t === 'leads') text = leadsText(state);
  else {
    const m = /^done\s+([a-z0-9]{6})$/.exec(t);
    if (m) {
      const lead = state.getLead(m[1].toUpperCase());
      if (lead) {
        lead.status = 'done';
        lead.completed = true;
        state.saveLead(lead);
        text = `Marked ${lead.ref} as done.`;
      } else {
        text = `I could not find ${m[1].toUpperCase()}.`;
      }
    }
  }
  if (text == null) return null;
  await sendDirect(deps, chatId, text);
  return { action: 'owner_command' };
}

/** The reply the owner typed under a lead alert goes to that customer. */
async function relayReply(data, body, deps, ownerChat, now) {
  let alert = relay.parseAlert(data.quotedMessage.body);
  let typed = body;
  if (!alert) {
    const c = relay.parseCombined(data.quotedMessage.body, body);
    if (!c) return null;
    if (c.needIndex) {
      await sendDirect(deps, ownerChat, 'Which customer is this for? Please swipe-reply to that combined message again and start with the number of the customer, like: 2 yes sir, I will send the link.');
      return { action: 'relay_unclear' };
    }
    alert = c;
    typed = c.text;
  }
  const made = relay.compose(typed);
  const client = alert.gifting2 && deps.gifting2Client ? deps.gifting2Client : alert.gifting && deps.giftingClient ? deps.giftingClient : deps.openwa;
  if (made.unclear) {
    await sendDirect(deps, ownerChat, `I could not turn that into a message for +${alert.phone}. Please swipe-reply to the same alert again and type the exact words you want me to send.`);
    return { action: 'relay_unclear' };
  }
  try {
    await client.sendText(`${alert.phone}@c.us`, made.text); // a person asked for this reply, so no waiting
  } catch (e) {
    (deps.log || (() => {}))(`[relay] send failed for ${maskPhone(alert.phone)}: ${e.message}`);
    await sendDirect(deps, ownerChat, `I could not send your reply to +${alert.phone} just now (${e.message}). Please try again in a minute.`);
    return { action: 'relay_failed' };
  }
  deps.state.bump('relayed', now);
  await sendDirect(deps, ownerChat, `Sent to +${alert.phone}${alert.gifting ? ' from the gifting number' : ''}: ${made.text}`);
  return { action: 'relayed' };
}


/** Read a picture or file the customer sent (OCR, PDF text, Excel rows, optional photo description). Never throws. */
async function readIncoming(deps, chatId, data) {
  try {
    if (!deps.openwa || !deps.openwa.media || !data.id) return { text: '', kind: '' };
    if (!/^(image|document|sticker)$/.test(data.type || '')) return { text: '', kind: '' };
    const buf = await deps.openwa.media(chatId, data.id);
    if (!buf) return { text: '', kind: '' };
    const vision = deps.config && deps.config.vision;
    return await (deps.readMedia || readMedia)(buf, { type: data.type, mimetype: data.mimetype || data.mimeType, filename: data.filename }, { vision, nvidia: deps.config && deps.config.nvidia, fetchImpl: deps.fetchImpl });
  } catch (e) {
    if (deps.log) deps.log(`[media] could not read: ${e.message}`);
    return { text: '', kind: '' };
  }
}

/** While a person is on a lead, anything more the customer writes is passed on to the staff chat (a few times only). */
async function forwardFollowUp(deps, chatId, phone, body, data, now) {
  const { state, config } = deps;
  const f = state.data.followUp && state.data.followUp[chatId];
  if (!f || f.until < now || f.n >= 6 || !config.staffChat) return;
  // the team is already chatting with this customer on the phone and can read every message: nothing to forward
  const hr = state.data.humanReplied && state.data.humanReplied[chatId];
  if (hr && now - hr < 24 * HOUR) return;
  const textual = !data.type || data.type === 'chat' || data.type === 'text';
  let text = textual ? body : `(${data.type || 'file'} sent)`;
  if (!textual && !body) {
    const seen = await readIncoming(deps, chatId, data);
    if (seen.text) text = `(${data.type || 'file'} sent, ${seen.kind === 'photo' ? 'looks like' : 'it says'}: ${seen.text.replace(/\s+/g, ' ').slice(0, 300)})`;
  }
  if (!String(text).trim() || /^[\s?!.,]+$/.test(String(text))) return;
  f.n += 1;
  state._save();
  const who = phone || String(chatId).split('@')[0];
  // what a customer says after the team was told goes into the combined message; only a bulk need is sent on its own
  const msg = `[Follow-up] from +${who}: ${String(text).slice(0, 400)}${via(deps, chatId)}`;
  await alertStaff(deps, msg, { force: true, tier: isBulky(msg) ? 'bulk' : 'other' });
}

// ---------------------------------------------------------------- pending answers

async function continuePending({ deps, pending, chatId, phone, body, intent, now }) {
  const { state } = deps;

  if (pending.kind === 'bulk_details') {
    if (intent === 'human') return null;
    state.clearPending(chatId);
    return reply(deps, chatId, T.bulkThanks(chatId), 'bulk_details', now, {
      handoff: { kind: 'Bulk enquiry details', phone, body },
      startHandoff: true,
    });
  }

  if (pending.kind === 'catalogue_ask') {
    if (['human', 'cancel', 'opt_out'].includes(intent) || (intent === 'tracking' && /#/.test(body))) return null;
    state.clearPending(chatId);
    return sendCatalogue({ deps, chatId, phone, body: `${(pending.meta && pending.meta.first) || ''} ${body}`.trim(), shown: body, now });
  }

  if (pending.kind === 'support_brand') {
    const b = brands.find(body);
    if (!b || ['cancel', 'opt_out'].includes(intent)) {
      state.clearPending(chatId);
      return null;
    }
    state.clearPending(chatId);
    return reply(deps, chatId, brands.line(b), 'support_brand', now, {
      handoff: { kind: `Customer says the brand is ${b.name}`, phone, body: `${(pending.meta && pending.meta.first) || ''} | brand: ${b.name}` },
      startHandoff: true,
    });
  }

  if (pending.kind === 'qualify') {
    if (deps.channel !== 'gifting' && catalogue.asks(body) && !/#\d/.test(body)) {
      state.clearPending(chatId);
      return sendCatalogue({ deps, chatId, phone, body: `${(pending.meta && pending.meta.first) || ''} ${body}`.trim(), shown: body, now });
    }
    // a bare number is the answer to "how many pieces", never an order number
    const bareNumber = /^\s*\d{1,6}\s*(pcs|pieces|piece|units|no['’`]?s|nos|qty)?\s*[.!]?\s*$/i.test(body);
    if (['human', 'cancel', 'tracking', 'support', 'bulk'].includes(intent) && intent !== 'bulk' && !(intent === 'tracking' && bareNumber)) return null;
    const meta = pending.meta || { have: {}, asked: [] };
    if (deps.channel === 'gifting' && !meta.site) meta.site = siteOf(deps, chatId);
    const r = chatModule(deps).step(meta, body, await llmHint(deps, body));
    if (!r.done) {
      state.setPending(chatId, 'qualify', 24 * HOUR, now, r.meta);
      return reply(deps, chatId, r.text, 'qualify', now);
    }
    state.clearPending(chatId);
    state.bump('qualified', now);
    const who = `+${phone || 'unknown'}`;
    return reply(deps, chatId, r.text, 'qualified', now, {
      startHandoff: true,
      staffText: staffNote(deps.channel === 'gifting' ? (r.big ? 'Corporate gifting lead (25+ pieces, call them)' : 'Corporate gifting lead') : r.big ? 'Customer requirement (10+ pieces, call them)' : 'Customer requirement', who, `${r.summary}\nFirst message: ${r.meta.first || '(picture or file)'}`),
    });
  }

  if (pending.kind === 'invoice_ask_number') {
    state.clearPending(chatId);
    const n = extractOrderNumber(body);
    if (!n || ['human', 'opt_out', 'cancel'].includes(intent)) return null;
    return handleInvoice({ deps, chatId, phone, body, orderNumber: n, now });
  }

  if (pending.kind === 'cancel_ask_number') {
    state.clearPending(chatId);
    const n = extractOrderNumber(body);
    if (!n || ['human', 'opt_out'].includes(intent)) return null;
    return handleCancel({ deps, chatId, phone, body, orderNumber: n, now });
  }

  if (pending.kind === 'cancel_confirm') {
    const n = pending.meta && pending.meta.orderNumber;
    if (YES.test(body)) {
      state.clearPending(chatId);
      state.bump('cancel_requests', now);
      const fin = (pending.meta && pending.meta.financialStatus) || 'payment status unknown';
      return reply(deps, chatId, T.cancelLogged(n), 'cancel_confirmed', now, {
        handoff: { kind: `Cancellation request for #${n} (${fin})`, phone, body: 'Customer confirmed. Please cancel and refund in Shopify.' },
      });
    }
    if (NO.test(body)) {
      state.clearPending(chatId);
      return reply(deps, chatId, T.cancelKept(n), 'cancel_kept', now);
    }
    state.clearPending(chatId); // something else was said, treat it as a fresh message
    return null;
  }
  return null;
}

/** True when the team has already written in this chat (checked once, remembered). Unsure means treat as known. */
async function isKnownContact(deps, chatId, now) {
  const { state } = deps;
  state.data.giftSeen = state.data.giftSeen || {};
  const mark = state.data.giftSeen[chatId];
  if (mark) return mark === 'known';
  if (!deps.openwa.history) return false;
  try {
    const msgs = await deps.openwa.history(chatId, 40);
    const arr = Array.isArray(msgs) ? msgs : (msgs && (msgs.data || msgs.messages)) || [];
    const ours = arr.some((m) => m && m.fromMe && !state.isBotMessage(m.id));
    state.data.giftSeen[chatId] = ours ? 'known' : 'new';
    if (ours) state.startHandoff(chatId, 30 * 24 * HOUR, now);
    state._save();
    return ours;
  } catch (e) {
    (deps.log || (() => {}))(`[gifting] could not check history for ${maskPhone(chatId)}: ${e.message}`);
    return true; // not sure, so stay silent rather than answer a supplier
  }
}

// ---------------------------------------------------------------- things that are not product enquiries

const OUR_PAPER = /\b(tax\s*invoice|nalanda\s*enterprises|invoice\s*(no|number|#)|gstin|irn\b|e-?way\s*bill|delivery\s*challan|credit\s*note)\b/i;
const PRODUCT_TEXT = (t) => Boolean(t) && (gifting.PRODUCT_ANY.test(t) || gifting.GIFT_WORDS.test(t));

/**
 * Something we cannot place. No product questions: one short human line (or nothing for a known contact the team already talks to),
 * and the owner is told exactly what came in so a person can answer.
 */
async function passToTeam({ deps, chatId, phone, body, now, kind, who, lang }) {
  const line = lang === 'en'
    ? v2(chatId, ['Okay sir, I am passing this to the team and will let you know here.', 'Noted sir, let me check this with the team and get back to you.'])
    : v2(chatId, ['Theek hai sir, main team ko bhej deta hoon, abhi yahin bata dunga.', 'Ji sir, main dekh ke batata hoon, thoda time dijiye.']);
  deps.state.bump('passed_to_team', now);
  return reply(deps, chatId, line, 'to_team', now, {
    handoff: { kind: `${who ? `${who}: ` : ''}${kind}`, phone, body: String(body || '').slice(0, 300) },
    startHandoff: true,
  });
}

// ---------------------------------------------------------------- finding out what the customer needs

/**
 * When the plain rules find no product and no quantity in what the customer wrote, ask the reader model what they mean.
 * It only fills in a product and a quantity (never wording the customer sees). Null when the rules were enough or it is off.
 */
async function llmHint(deps, body) {
  try {
    if (!deps.llm || !deps.llm.extract || deps.channel !== 'gifting' || !body || String(body).trim().length < 3) return null;
    const rules = gifting.parse(body, null);
    if ((rules.items && rules.items.length) || rules.qty) return null;
    const out = await deps.llm.extract(body);
    if (out && (out.product || out.qty)) deps.state.bump('llm_read', Date.now());
    return out && (out.product || out.qty) ? out : null;
  } catch {
    return null;
  }
}

async function startQualify({ deps, chatId, phone, body, source, now, note, shown }) {
  const r = chatModule(deps).start(body, source, chatId, siteOf(deps, chatId), await llmHint(deps, body));
  if (r.done) {
    deps.state.bump('qualified', now);
    return reply(deps, chatId, r.text, 'qualified', now, {
      startHandoff: true,
      staffText: staffNote(deps.channel === 'gifting' ? (r.big ? 'Corporate gifting lead (25+ pieces, call them)' : 'Corporate gifting lead') : 'Customer requirement', `+${phone || 'unknown'}`, `${r.summary}\nFirst message: ${shown || body || '(picture or file)'}`),
    });
  }
  deps.state.setPending(chatId, 'qualify', 24 * HOUR, now, r.meta);
  deps.state.bump('qualify_started', now);
  return reply(deps, chatId, r.text, 'qualify', now, note ? { handoff: { kind: note + ', asked what they need', phone, body: '' } } : {});
}


// ---------------------------------------------------------------- catalogue for gadgets and mobile accessories

/** Talk first: ask what kind of items, then send the catalogue. If they already named a category, send it straight away. */
async function startCatalogue({ deps, chatId, phone, body, now }) {
  if (!catalogue.filesFor(body).length) return startQualify({ deps, chatId, phone, body, source: 'text', now });
  if (catalogue.namesCategory(body)) return sendCatalogue({ deps, chatId, phone, body, shown: body, now });
  deps.state.setPending(chatId, 'catalogue_ask', 24 * HOUR, now, { first: body.slice(0, 200) });
  return reply(deps, chatId, v2(chatId, [
    'Sure sir. We have gadgets and mobile accessories in ready stock. What kind of items are you looking for, earbuds, smartwatches, power banks, chargers, speakers or something else?',
    'Yes sir, we have a good range of gadgets and mobile accessories in stock. Which items do you need, earbuds, smartwatches, power banks, chargers, cables or speakers?',
  ]), 'catalogue_ask', now);
}

/** Send the catalogue file(s), then one line asking for items and quantity, and tell the team. */
async function sendCatalogue({ deps, chatId, phone, body, shown, now }) {
  const { state, openwa } = deps;
  const files = catalogue.filesFor(body);
  if (!files.length || !openwa.sendDocument) return startQualify({ deps, chatId, phone, body: shown || body, source: 'text', now });
  try {
    for (let i = 0; i < files.length; i++) {
      if (deps.humanize) await deps.humanize.beforeSend('These are all our items in ready stock sir.');
      const cap = i === 0 ? (files.length > 1 ? 'These are all our items in ready stock sir, catalogue and dealer price list.' : 'These are all our items in ready stock sir.') : '';
      const sent = await openwa.sendDocument(chatId, catalogue.readBase64(files[i].path), cap, files[i].name);
      if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
    }
  } catch (e) {
    (deps.log || (() => {}))(`[catalogue] send failed for ${maskPhone(chatId)}: ${e.message}`);
    return startQualify({ deps, chatId, phone, body: shown || body, source: 'text', now });
  }
  state.bump('catalogue_sent', now);
  return reply(deps, chatId, v2(chatId, [
    'Please let me know which items and how many pieces you need sir, our team will send you the best rate.',
    'Tell me the items and quantity you need sir, our team will quote you the best price here.',
  ]), 'catalogue', now, {
    startHandoff: true,
    staffText: staffNote('Catalogue sent', `+${phone || 'unknown'}`, `Sent ${files.map((f) => (f.key === 'dealer' ? 'catalogue with dealer price list' : 'MRP catalogue')).join(' and ')}. Customer said: ${String(shown || body).replace(/\s+/g, ' ').slice(0, 200)}`),
  });
}

// ---------------------------------------------------------------- tracking and cancellation

async function lookup({ deps, orderNumber, phone }) {
  return lookupOrder({
    shopify: deps.config.shopify,
    orderNumber,
    senderPhone: phone,
    fetchImpl: deps.fetchImpl,
  });
}

async function handleTracking({ deps, chatId, phone, body, orderNumber, now }) {
  const { config, state } = deps;
  if (!orderNumber) {
    // No order number: the phone number is enough. Use the one written in the message, else the one they are writing from.
    const typed = phoneFromText(body);
    const tries = [...new Set([typed, phoneKey(phone)].filter(Boolean))];
    if (!config.shopify || !tries.length) return reply(deps, chatId, T.askOrderNumber(chatId), 'tracking', now);
    for (const p of tries) {
      let r;
      try {
        r = await findOrderByCustomerPhone({ shopify: config.shopify, phone: p, fetchImpl: deps.fetchImpl });
      } catch (e) {
        (deps.log || console.error)('[tracking] phone lookup failed', e.message);
        return reply(deps, chatId, T.lookupFailed(), 'tracking', now, { handoff: { kind: 'Order tracking (lookup failed)', phone, body }, startHandoff: true });
      }
      if (!r.found) continue;
      state.bump('tracking_answered', now);
      const own = p === phoneKey(phone);
      return reply(deps, chatId, orderStatus(r.order), 'tracking', now, own ? {} : { staffText: staffNote(`Order ${r.order.name} status sent by phone number written in the message (payment: ${r.order.financialStatus || 'unknown'}, ${r.order.fulfillmentStatus || 'unknown'})`, `+${phone || 'unknown'}`, body) });
    }
    return reply(deps, chatId, T.askOrderNumber(chatId), 'tracking', now);
  }

  if (!config.shopify) {
    return reply(deps, chatId, T.lookupFailed(), 'tracking', now, {
      handoff: { kind: 'Order tracking (lookup off)', phone, body },
      startHandoff: true,
    });
  }
  let result;
  try {
    result = await lookup({ deps, orderNumber, phone });
  } catch (e) {
    (deps.log || console.error)('[tracking] lookup failed', e.message);
    return reply(deps, chatId, T.lookupFailed(), 'tracking', now, {
      handoff: { kind: 'Order tracking (lookup failed)', phone, body },
      startHandoff: true,
    });
  }
  if (!result.found) return reply(deps, chatId, T.notFound(orderNumber, chatId), 'tracking', now);
  if (!result.verified) {
    // Status only (no personal details). Staff are told, with the payment status, so odd cases get a look.
    state.bump('tracking_unverified', now);
    return reply(deps, chatId, orderStatus(result.order), 'tracking', now, {
      staffText: staffNote(`Order #${orderNumber} status sent to a different phone (payment: ${result.order.financialStatus || 'unknown'}, ${result.order.fulfillmentStatus || 'unknown'})`, `+${phone || 'unknown'}`, body),
    });
  }
  state.bump('tracking_answered', now);
  return reply(deps, chatId, orderStatus(result.order), 'tracking', now);
}

// Customer wants the bill: fetch the order from Shopify (only if the number is theirs) and send a PDF.
async function handleInvoice({ deps, chatId, phone, body, orderNumber, now }) {
  const { config, state, openwa } = deps;
  const log = deps.log || (() => {});
  let n = orderNumber;
  if (!n && config.shopify) {
    try {
      const r = await findRecentOrderByPhone({ shopify: config.shopify, senderPhone: phone, fetchImpl: deps.fetchImpl, now: () => now });
      if (r.found && r.order && /\d+/.test(r.order.name)) n = r.order.name.replace(/\D/g, '');
    } catch (e) { log('[invoice] recent order lookup failed', e.message); }
  }
  if (!n) {
    state.setPending(chatId, 'invoice_ask_number', 24 * HOUR, now);
    return reply(deps, chatId, T.askInvoiceOrder(chatId), 'invoice', now);
  }
  const handoffFail = (kind) => reply(deps, chatId, T.invoiceFailed(), 'invoice', now, { handoff: { kind, phone, body }, startHandoff: true });
  if (!config.shopify || !openwa.sendDocument) return handoffFail('Invoice request (lookup off)');
  let result;
  try {
    result = await lookup({ deps, orderNumber: n, phone });
  } catch (e) {
    log('[invoice] lookup failed', e.message);
    return handoffFail('Invoice request (lookup failed)');
  }
  if (!result.found) return reply(deps, chatId, T.notFound(n, chatId), 'invoice', now);
  if (!result.verified) {
    state.bump('tracking_unverified', now);
    return reply(deps, chatId, T.unverified(), 'invoice', now, { handoff: { kind: `Unverified invoice request for #${n}`, phone, body } });
  }
  try {
    if (deps.humanize) await deps.humanize.beforeSend('x'.repeat(120));
    const pdf = await buildInvoicePdf(result.order.invoice, config.seller);
    const sent = await openwa.sendDocument(chatId, pdf.toString('base64'), T.invoiceSent(n, chatId), `Invoice-${n}.pdf`);
    if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
    state.rememberBotText(chatId, T.invoiceSent(n, chatId), now);
  } catch (e) {
    log('[invoice] send failed', e.message);
    return handoffFail(`Invoice request for #${n} (send failed)`);
  }
  state.bump('invoice_sent', now);
  return { action: 'replied', intent: 'invoice' };
}

// "Is my order confirmed?" Answer only when the order is really in Shopify under the sender's own phone.
async function handleOrderStatus({ deps, chatId, phone, body, orderNumber, now }) {
  const { config, state } = deps;
  if (orderNumber) return handleTracking({ deps, chatId, phone, body, orderNumber, now });
  const handOff = (kind) =>
    reply(deps, chatId, T.lookupFailed(), 'order_status', now, { handoff: { kind, phone, body }, startHandoff: true });
  if (!config.shopify) return handOff('Order confirmation question (lookup off)');
  let result;
  try {
    result = await findRecentOrderByPhone({ shopify: config.shopify, senderPhone: phone, fetchImpl: deps.fetchImpl, now: () => now });
  } catch (e) {
    (deps.log || console.error)('[order_status] lookup failed', e.message);
    return handOff('Order confirmation question (lookup failed)');
  }
  if (!result.found) return reply(deps, chatId, T.askOrderNumber(chatId), 'order_status', now);
  const o = result.order;
  state.bump('tracking_answered', now);
  if (o.cancelledAt || SHIPPED.has(o.fulfillmentStatus)) return reply(deps, chatId, orderStatus(o), 'order_status', now);
  return reply(deps, chatId, T.orderConfirmed(o.name), 'order_status', now);
}

async function handleCancel({ deps, chatId, phone, body, orderNumber, now }) {
  const { config, state } = deps;
  if (!orderNumber) {
    state.setPending(chatId, 'cancel_ask_number', 15 * MIN, now);
    return reply(deps, chatId, T.cancelAskNumber(), 'cancel', now);
  }
  if (!config.shopify) {
    return reply(deps, chatId, T.lookupFailed(), 'cancel', now, {
      handoff: { kind: `Cancellation request for #${orderNumber} (lookup off)`, phone, body },
      startHandoff: true,
    });
  }
  let result;
  try {
    result = await lookup({ deps, orderNumber, phone });
  } catch (e) {
    (deps.log || console.error)('[cancel] lookup failed', e.message);
    return reply(deps, chatId, T.lookupFailed(), 'cancel', now, {
      handoff: { kind: `Cancellation request for #${orderNumber} (lookup failed)`, phone, body },
      startHandoff: true,
    });
  }
  if (!result.found) return reply(deps, chatId, T.notFound(orderNumber, chatId), 'cancel', now);
  if (!result.verified) {
    state.bump('tracking_unverified', now);
    return reply(deps, chatId, T.unverified(), 'cancel', now, {
      handoff: { kind: `Unverified cancellation request for #${orderNumber}`, phone, body },
    });
  }
  const order = result.order;
  if (order.cancelledAt) return reply(deps, chatId, T.alreadyCancelled(orderNumber), 'cancel', now);
  if (SHIPPED.has(order.fulfillmentStatus)) {
    return reply(deps, chatId, T.cannotCancelShipped(orderNumber), 'cancel', now, {
      handoff: { kind: `Cancellation request for #${orderNumber}, already shipped`, phone, body },
      startHandoff: true,
    });
  }
  state.setPending(chatId, 'cancel_confirm', 30 * MIN, now, {
    orderNumber,
    financialStatus: order.financialStatus || null,
  });
  return reply(deps, chatId, T.cancelConfirm(orderNumber), 'cancel', now);
}

// ---------------------------------------------------------------- website enquiries

async function finalizeLead(deps, lead, chatId, now) {
  const kind = leads.grade(lead);
  lead.completed = true;
  lead.status = kind === 'hot' || kind === 'warm' ? 'needs_call' : kind;
  deps.state.saveLead(lead);
  deps.state.bump(`lead_${kind}`, now);
  return reply(deps, chatId, T.leadDone(lead, kind), `lead_${kind}`, now, { staffText: leadAlert(lead, kind), noVia: true, alertOpts: { force: true, line: 'Website forms', tier: kind === 'hot' || kind === 'warm' ? 'bulk' : 'other' } });
}

/** The customer tapped the website chat button, so their first message carries the enquiry ref. */
async function handleLeadArrival({ deps, lead, chatId, now }) {
  const { state } = deps;
  if (lead.completed) return reply(deps, chatId, T.leadKnown(lead), 'lead_known', now);
  lead.chatId = chatId;
  lead.lastActivity = now;
  const first = !lead.started;
  lead.started = true;
  state.saveLead(lead);
  if (lead.step === 'done') return finalizeLead(deps, lead, chatId, now);
  const text = first ? T.leadHello(lead, T.leadAsk(lead.step, lead)) : T.leadNext(lead.step, lead);
  return reply(deps, chatId, text, 'lead_question', now);
}

async function handleLeadReply({ deps, lead, chatId, body, intent, now }) {
  // a plain "hi" is not an answer, just ask the current question again
  if (intent === 'menu') return reply(deps, chatId, T.leadNext(lead.step, lead), 'lead_question', now);
  const before = lead.step;
  leads.applyAnswer(lead, body, now);
  deps.state.saveLead(lead);
  if (lead.step === 'done') return finalizeLead(deps, lead, chatId, now);
  const text = lead.step === before ? T.leadAskAgain(lead.step, lead) : T.leadNext(lead.step, lead);
  return reply(deps, chatId, text, 'lead_question', now);
}

/**
 * A new enquiry from the website form (server to server, already signature checked).
 * Starts the chat on WhatsApp when allowed, and always makes sure a person hears about it.
 */
async function intakeLead(input, deps) {
  const { state, config } = deps;
  const now = deps.now ? deps.now() : Date.now();
  const log = deps.log || (() => {});

  const phone = leads.normalizePhone(input && input.phone);
  if (!phone) return { ok: false, status: 400, error: 'invalid phone' };

  const dup = state.recentLeadByPhone(phone, now);
  if (dup) return { ok: true, ref: dup.ref, duplicate: true };
  if (!state.allowIntake(config.leads.intakePerHour, now)) return { ok: false, status: 429, error: 'too many submissions' };

  const lead = leads.createLead(input, now);
  state.saveLead(lead);
  state.bump('lead_new', now);

  let started = false;
  if (config.leads.proactive && state.allowProactive(config.leads.proactivePerDay, now)) {
    try {
      const text = lead.step === 'done' ? T.leadDone(lead, leads.grade(lead)) : T.leadHello(lead, T.leadAsk(lead.step, lead));
      state.rememberBotText(lead.chatId, text, now);
      const sent = await deps.openwa.sendText(lead.chatId, text);
      if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
      started = true;
      lead.started = true;
    } catch (e) {
      log(`[lead] WhatsApp send failed for ${maskPhone(lead.phone)}: ${e.message}`);
      state.bump('send_failed', now);
    }
  }

  if (lead.step === 'done') {
    const kind = leads.grade(lead);
    lead.completed = true;
    lead.status = kind === 'hot' || kind === 'warm' ? 'needs_call' : kind;
    state.bump(`lead_${kind}`, now);
    state.saveLead(lead);
    await alertStaff(deps, leadAlert(lead, kind), { force: true, line: 'Website forms' });
  } else if (!started) {
    lead.status = 'needs_call';
    state.saveLead(lead);
    await alertStaff(deps, `${leadNew(lead)} I could not message them on WhatsApp, please call.`, { force: true, line: 'Website forms' });
  } else {
    state.saveLead(lead);
    if (config.leads.notifyOnCreate) await alertStaff(deps, leadNew(lead), { force: true, line: 'Website forms' });
  }
  return { ok: true, ref: lead.ref, whatsapp: started };
}

// ---------------------------------------------------------------- sending

async function reply(deps, chatId, text, intent, now, opts = {}) {
  const { state, openwa, config } = deps;
  const log = deps.log || (() => {});

  if (!state.allowReply(chatId, config.limits.repliesPerChatPerHour, HOUR, now)) {
    log(`[limit] reply budget reached for ${maskPhone(chatId)}`);
    state.bump('rate_limited', now);
    return { action: 'rate_limited', intent };
  }
  // a flood of answers to one chat inside 10 minutes is never a normal conversation: hold back, but never mute a real customer
  if (!state.allowReply(`${chatId}#burst`, 8, 10 * 60000, now)) {
    log(`[limit] burst, holding back for ${maskPhone(chatId)}`);
    state.bump('rate_limited', now);
    return { action: 'rate_limited', intent };
  }
  try {
    if (deps.humanize) await deps.humanize.beforeSend('x'.repeat(120));
    const pdf = await buildInvoicePdf(result.order.invoice, config.seller);
    const sent = await openwa.sendDocument(chatId, pdf.toString('base64'), T.invoiceSent(n, chatId), `Invoice-${n}.pdf`);
    if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
    state.rememberBotText(chatId, T.invoiceSent(n, chatId), now);
  } catch (e) {
    log('[invoice] send failed', e.message);
    return handoffFail(`Invoice request for #${n} (send failed)`);
  }
  state.bump('invoice_sent', now);
  return { action: 'replied', intent: 'invoice' };
}

// "Is my order confirmed?" Answer only when the order is really in Shopify under the sender's own phone.
async function handleOrderStatus({ deps, chatId, phone, body, orderNumber, now }) {
  const { config, state } = deps;
  if (orderNumber) return handleTracking({ deps, chatId, phone, body, orderNumber, now });
  const handOff = (kind) =>
    reply(deps, chatId, T.lookupFailed(), 'order_status', now, { handoff: { kind, phone, body }, startHandoff: true });
  if (!config.shopify) return handOff('Order confirmation question (lookup off)');
  let result;
  try {
    result = await findRecentOrderByPhone({ shopify: config.shopify, senderPhone: phone, fetchImpl: deps.fetchImpl, now: () => now });
  } catch (e) {
    (deps.log || console.error)('[order_status] lookup failed', e.message);
    return handOff('Order confirmation question (lookup failed)');
  }
  if (!result.found) return reply(deps, chatId, T.askOrderNumber(chatId), 'order_status', now);
  const o = result.order;
  state.bump('tracking_answered', now);
  if (o.cancelledAt || SHIPPED.has(o.fulfillmentStatus)) return reply(deps, chatId, orderStatus(o), 'order_status', now);
  return reply(deps, chatId, T.orderConfirmed(o.name), 'order_status', now);
}

async function handleCancel({ deps, chatId, phone, body, orderNumber, now }) {
  const { config, state } = deps;
  if (!orderNumber) {
    state.setPending(chatId, 'cancel_ask_number', 15 * MIN, now);
    return reply(deps, chatId, T.cancelAskNumber(), 'cancel', now);
  }
  if (!config.shopify) {
    return reply(deps, chatId, T.lookupFailed(), 'cancel', now, {
      handoff: { kind: `Cancellation request for #${orderNumber} (lookup off)`, phone, body },
      startHandoff: true,
    });
  }
  let result;
  try {
    result = await lookup({ deps, orderNumber, phone });
  } catch (e) {
    (deps.log || console.error)('[cancel] lookup failed', e.message);
    return reply(deps, chatId, T.lookupFailed(), 'cancel', now, {
      handoff: { kind: `Cancellation request for #${orderNumber} (lookup failed)`, phone, body },
      startHandoff: true,
    });
  }
  if (!result.found) return reply(deps, chatId, T.notFound(orderNumber, chatId), 'cancel', now);
  if (!result.verified) {
    state.bump('tracking_unverified', now);
    return reply(deps, chatId, T.unverified(), 'cancel', now, {
      handoff: { kind: `Unverified cancellation request for #${orderNumber}`, phone, body },
    });
  }
  const order = result.order;
  if (order.cancelledAt) return reply(deps, chatId, T.alreadyCancelled(orderNumber), 'cancel', now);
  if (SHIPPED.has(order.fulfillmentStatus)) {
    return reply(deps, chatId, T.cannotCancelShipped(orderNumber), 'cancel', now, {
      handoff: { kind: `Cancellation request for #${orderNumber}, already shipped`, phone, body },
      startHandoff: true,
    });
  }
  state.setPending(chatId, 'cancel_confirm', 30 * MIN, now, {
    orderNumber,
    financialStatus: order.financialStatus || null,
  });
  return reply(deps, chatId, T.cancelConfirm(orderNumber), 'cancel', now);
}

// ---------------------------------------------------------------- website enquiries

async function finalizeLead(deps, lead, chatId, now) {
  const kind = leads.grade(lead);
  lead.completed = true;
  lead.status = kind === 'hot' || kind === 'warm' ? 'needs_call' : kind;
  deps.state.saveLead(lead);
  deps.state.bump(`lead_${kind}`, now);
  return reply(deps, chatId, T.leadDone(lead, kind), `lead_${kind}`, now, { staffText: leadAlert(lead, kind), noVia: true, alertOpts: { force: true, line: 'Website forms', tier: kind === 'hot' || kind === 'warm' ? 'bulk' : 'other' } });
}

/** The customer tapped the website chat button, so their first message carries the enquiry ref. */
async function handleLeadArrival({ deps, lead, chatId, now }) {
  const { state } = deps;
  if (lead.completed) return reply(deps, chatId, T.leadKnown(lead), 'lead_known', now);
  lead.chatId = chatId;
  lead.lastActivity = now;
  const first = !lead.started;
  lead.started = true;
  state.saveLead(lead);
  if (lead.step === 'done') return finalizeLead(deps, lead, chatId, now);
  const text = first ? T.leadHello(lead, T.leadAsk(lead.step, lead)) : T.leadNext(lead.step, lead);
  return reply(deps, chatId, text, 'lead_question', now);
}

async function handleLeadReply({ deps, lead, chatId, body, intent, now }) {
  // a plain "hi" is not an answer, just ask the current question again
  if (intent === 'menu') return reply(deps, chatId, T.leadNext(lead.step, lead), 'lead_question', now);
  const before = lead.step;
  leads.applyAnswer(lead, body, now);
  deps.state.saveLead(lead);
  if (lead.step === 'done') return finalizeLead(deps, lead, chatId, now);
  const text = lead.step === before ? T.leadAskAgain(lead.step, lead) : T.leadNext(lead.step, lead);
  return reply(deps, chatId, text, 'lead_question', now);
}

/**
 * A new enquiry from the website form (server to server, already signature checked).
 * Starts the chat on WhatsApp when allowed, and always makes sure a person hears about it.
 */
async function intakeLead(input, deps) {
  const { state, config } = deps;
  const now = deps.now ? deps.now() : Date.now();
  const log = deps.log || (() => {});

  const phone = leads.normalizePhone(input && input.phone);
  if (!phone) return { ok: false, status: 400, error: 'invalid phone' };

  const dup = state.recentLeadByPhone(phone, now);
  if (dup) return { ok: true, ref: dup.ref, duplicate: true };
  if (!state.allowIntake(config.leads.intakePerHour, now)) return { ok: false, status: 429, error: 'too many submissions' };

  const lead = leads.createLead(input, now);
  state.saveLead(lead);
  state.bump('lead_new', now);

  let started = false;
  if (config.leads.proactive && state.allowProactive(config.leads.proactivePerDay, now)) {
    try {
      const text = lead.step === 'done' ? T.leadDone(lead, leads.grade(lead)) : T.leadHello(lead, T.leadAsk(lead.step, lead));
      state.rememberBotText(lead.chatId, text, now);
      const sent = await deps.openwa.sendText(lead.chatId, text);
      if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
      started = true;
      lead.started = true;
    } catch (e) {
      log(`[lead] WhatsApp send failed for ${maskPhone(lead.phone)}: ${e.message}`);
      state.bump('send_failed', now);
    }
  }

  if (lead.step === 'done') {
    const kind = leads.grade(lead);
    lead.completed = true;
    lead.status = kind === 'hot' || kind === 'warm' ? 'needs_call' : kind;
    state.bump(`lead_${kind}`, now);
    state.saveLead(lead);
    await alertStaff(deps, leadAlert(lead, kind), { force: true, line: 'Website forms' });
  } else if (!started) {
    lead.status = 'needs_call';
    state.saveLead(lead);
    await alertStaff(deps, `${leadNew(lead)} I could not message them on WhatsApp, please call.`, { force: true, line: 'Website forms' });
  } else {
    state.saveLead(lead);
    if (config.leads.notifyOnCreate) await alertStaff(deps, leadNew(lead), { force: true, line: 'Website forms' });
  }
  return { ok: true, ref: lead.ref, whatsapp: started };
}

// ---------------------------------------------------------------- sending

async function reply(deps, chatId, text, intent, now, opts = {}) {
  const { state, openwa, config } = deps;
  const log = deps.log || (() => {});

  if (!state.allowReply(chatId, config.limits.repliesPerChatPerHour, HOUR, now)) {
    log(`[limit] reply budget reached for ${maskPhone(chatId)}`);
    state.bump('rate_limited', now);
    return { action: 'rate_limited', intent };
  }
  // more than 4 answers to one chat inside 10 minutes means we may be talking to a machine: pause that chat for an hour
  if (!state.allowReply(`${chatId}#burst`, 4, 10 * 60000, now)) {
    state.data.muted = state.data.muted || {};
    state.data.muted[chatId] = now + 1 * HOUR;
    state._save();
    log(`[limit] burst, pausing ${maskPhone(chatId)} for an hour`);
    state.bump('rate_limited', now);
    return { action: 'rate_limited', intent };
  }
  try {
    if (deps.humanize) {
      await deps.humanize.beforeSend(text); // a short typing pause, like a person
      if (state.handoffActive(chatId, Date.now())) return { action: 'human_handling', intent }; // someone started chatting meanwhile
    }
    state.rememberBotText(chatId, text, now);
    const sent = await openwa.sendText(chatId, text);
    if (sent && sent.messageId) state.rememberBotMessage(sent.messageId);
  } catch (e) {
    log(`[send] failed for ${maskPhone(chatId)}: ${e.message}`);
    state.bump('send_failed', now);
    return { action: 'send_failed', intent };
  }
  state.bump('replied', now);
  if (opts.startHandoff) state.startHandoff(chatId, config.limits.handoffHours * HOUR, now);
  if (opts.handoff || opts.startHandoff) state.bump('handoff', now);
  const alertText = opts.staffText
    ? opts.staffText + (opts.noVia ? '' : via(deps, chatId))
    : opts.handoff
      ? staffNote(opts.handoff.kind, `+${opts.handoff.phone || 'unknown'}`, opts.handoff.body) + via(deps, chatId)
      : null;
  if (alertText) {
    const kindText = opts.handoff ? opts.handoff.kind : (opts.staffText.match(/^\[([^\]]*)\]/) || [])[1] || '';
    const result = await alertStaff(deps, alertText, { kind: kindText, ...(opts.alertOpts || {}) });
    if (opts.startHandoff && opts.staffText && result !== 'skipped') {
      state.data.followUp = state.data.followUp || {};
      state.data.followUp[chatId] = { until: now + 24 * HOUR, n: 0 };
    }
  }
  log(`[reply] ${intent} -> ${maskPhone(chatId)}`);
  return { action: 'replied', intent };
}

module.exports = { handleEvent, intakeLead, maskPhone };
