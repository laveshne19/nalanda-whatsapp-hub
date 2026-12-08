'use strict';

// Customer-facing wording. Plain, short, written like a person at the shop.
// Rule for every string here: no em dashes, no robotic filler.

const { summary } = require('./leads');
const { formSource } = require('./channels');
const { pickVariant: v } = require('./humanize');

const SITE = 'https://www.nalandaenterprises.com';
const firstName = (lead) => (lead.name || '').split(' ')[0] || 'there';
const summaryLine = summary;

const T = {
  // Greeting and common questions have a few wordings so two customers never get the identical text.
  // The numbers 1 to 4 still work if a customer sends one, but they are not advertised any more.
  menu: (seed) =>
    v(seed, [
      'Hi sir, how may I help you?',
      'Hello sir, how can I help you?',
      'Hi sir, tell me how I can help you.',
    ]),

  askOrderNumber: (seed) =>
    v(seed, [
      'Sure sir, please send your order number, like #1234.',
      'Okay sir, please share the order number, something like #1234.',
      'Sure, I will check. Please send the order number sir, like #1234.',
    ]),

  askInvoiceOrder: (seed) =>
    v(seed, [
      'Sure, I will send your bill. Please share your order number, for example #1234.',
      'Of course, I will get your bill. Which order is it, could you send the number like #1234?',
    ]),
  invoiceSent: (n, seed) =>
    v(seed, [
      `Here is the bill for order #${n}. Let me know if anything in it needs correcting.`,
      `Sending you the bill for order #${n}. If something looks wrong in it, tell me and I will have it fixed.`,
    ]),
  invoiceFailed: () => 'I could not prepare the bill just now. I have asked our team to send it to you shortly.',

  notFound: (n, seed) =>
    v(seed, [
      `Sir, I am not able to find order #${n}. Please check the number once and send it again, or tell me and our team will look into it.`,
      `I cannot see order #${n} sir. Please check the number again. If it is correct, tell me and our team will help you.`,
    ]),

  unverified: () =>
    'Sir, for privacy I can share order details only from the phone number used on the order. ' +
    'Please tell me and our team will help you.',

  lookupFailed: () =>
    'Sir, I could not check that right now. I have passed it to our team, they will reply here soon.',

  orderConfirmed: (name) =>
    `Yes, your order #${String(name).replace(/^#/, '')} is confirmed. Our team will call you once to confirm the details, as we do for every order. Thank you for shopping with us.`,

  shipped: (name, fulfillments) => {
    const lines = [`Good news, your order #${String(name).replace(/^#/, '')} has been shipped.`];
    for (const f of fulfillments || []) {
      for (const t of f.trackingInfo || []) {
        const bits = [];
        if (t.company) bits.push(`Courier: ${t.company}`);
        if (t.number) bits.push(`Tracking ID: ${t.number}`);
        if (bits.length) lines.push(bits.join(', ') + '.');
        if (t.url) lines.push(`Track here: ${t.url}`);
      }
    }
    lines.push('It will reach you in a few days. Reply here if you need any help.');
    return lines.join('\n');
  },

  order: () =>
    `Happy to help. You can browse and order at ${SITE}, or tell us the product and quantity here ` +
    'and our team will confirm the price and availability. Reply 4 to talk to our team.',

  bulkAsk: (contact) =>
    'Thanks for your bulk or wholesale enquiry. Please share in one message:\n' +
    '1) the product(s)\n2) quantity\n3) your company name and city\n4) the date you need delivery by\n' +
    'Our team will call you with a quote.' +
    (contact ? ` You can also reach our wholesale desk directly on ${contact}.` : ''),

  // ---- order cancellation ----
  cancelAskNumber: () => 'I can help with that. Please send the order number you want to cancel, for example #1234.',
  cancelConfirm: (n) =>
    `Order #${n} has not shipped yet, so it can still be cancelled. Reply YES to cancel it, or NO to keep it.`,
  cancelLogged: (n) =>
    `Done, I have sent your cancellation request for order #${n} to our team. They will confirm here, and any refund goes back to the original payment method.`,
  cancelKept: (n) => `Okay, order #${n} stays as it is.`,
  alreadyCancelled: (n) => `Order #${n} is already cancelled.`,
  cannotCancelShipped: (n) =>
    `Order #${n} has already been shipped, so I cannot cancel it here. I have asked our team to help you with a return or refusal at delivery.`,

  // ---- website enquiries ----
  leadHello: (lead, question) =>
    `Hi ${firstName(lead)}, this is Nalanda Enterprises. Thanks for your enquiry${lead.product ? ` about ${lead.product}` : lead.occasion ? ` for ${lead.occasion}` : ''}. ` +
    `To get you the right quote quickly: ${question} (Reply STOP to opt out.)`,
  leadAsk: (step, lead) => {
    if (step === 'item') return 'which item are you looking for, and roughly how many units?';
    if (step === 'qty') return `how many units of ${lead.product || 'it'} do you need?`;
    return 'by what date do you need them? A rough date is fine, or say no fixed date.';
  },
  leadAskAgain: (step, lead) => {
    if (step === 'item') return 'Sorry, which item are you looking for?';
    if (step === 'qty') return 'Sorry, I need a number for the quote, like 50 or 200. How many units do you need?';
    return `And ${T.leadAsk(step, lead)}`;
  },
  leadNext: (step, lead) => {
    const q = T.leadAsk(step, lead);
    return `Thanks. ${q[0].toUpperCase()}${q.slice(1)}`;
  },
  leadFollowUp: (lead, n) => {
    const first = firstName(lead);
    const what = lead.product ? ` about ${lead.product}` : '';
    if (n === 0) return `Hi ${first}, just checking in on your enquiry${what}. Could you share the quantity and where you need delivery? We will then send you the best quote.`;
    if (n % 2 === 1) return `Hi ${first}, we would love to help with your enquiry${what}. A quick reply with the quantity and delivery city is all we need to get you a quote.`;
    return `Hi ${first}, our team is ready with your quote${what}. Reply here whenever you are ready and we will take it forward.`;
  },
  leadKnown: (lead) =>
    `We already have your enquiry (ref ${lead.ref}). Our team will be in touch shortly. If something has changed, just tell us here.`,
  leadDone: (lead, kind) => {
    const first = firstName(lead);
    if (kind === 'closed') return `No problem ${first}, thank you for letting us know. If you need anything later, message us here any time.`;
    if (kind === 'single') {
      return `Thanks ${first}. For one piece the easiest way is to order directly at ${SITE}. If you later need a larger quantity, message us here and we will quote you.`;
    }
    if (kind === 'low') {
      return `Thanks ${first}. For small quantities you can order directly at ${SITE}. If you would still like a quote, our team will message you.`;
    }
    return `Thank you ${first}, we have your enquiry: ${summaryLine(lead)}. Our team will call you ${kind === 'hot' ? 'shortly' : 'within one working day'}.`;
  },

  bulkThanks: (seed) =>
    v(seed, [
      'Okay sir, noted. Our team will get back to you here shortly.',
      'Thanks sir for the details, noted. Someone from our team will reply here shortly.',
    ]),

  human: (hours, seed) =>
    v(seed, [
      'Okay sir, I have let our team know. They will reply here soon.',
      'Sure sir, I have let our team know, they will get back to you here soon.',
    ]) + (hours ? ` Our hours: ${hours}.` : ''),

  proofReceived: (seed) =>
    v(seed, [
      'Got the photo sir, thank you. I have shared it with our team along with your message, they will check and reply here soon.',
      'Received sir, thanks. I have passed this to our team with your earlier message, they will look into it and get back to you here.',
    ]),

  supportNote: (seed) =>
    v(seed, [
      'Sorry for the trouble sir. I have noted this and passed it to our team, someone will call you in a while.',
      'Sorry about this sir. I have forwarded your query to our team, someone will call you shortly.',
    ]),

  support: () =>
    'Sorry for the trouble sir, thank you for telling us. I have passed this to our support team with your message, ' +
    'they will reply here soon. If you have the order number or a photo of the problem, please send it here.',

  unknown: () =>
    'Sorry sir, I did not get that. Please tell me if you want order status, a product, a bulk order, or to talk to our team.',

  optOut: () =>
    'You are unsubscribed from offers and updates. You will still get replies about your orders. Send START any time to rejoin.',

  optIn: () => 'You are subscribed to offers and updates. Send STOP any time to unsubscribe.',
};

const FULFILLMENT_TEXT = {
  UNFULFILLED: 'is being prepared',
  PARTIALLY_FULFILLED: 'has been partly shipped',
  FULFILLED: 'has been shipped',
  SCHEDULED: 'is scheduled for dispatch',
  ON_HOLD: 'is on hold',
  IN_PROGRESS: 'is being prepared',
  RESTOCKED: 'was returned to stock',
};

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

/** @param {{name:string,cancelledAt?:string|null,fulfillmentStatus:string,fulfillments:Array}} order */
function orderStatus(order) {
  const n = String(order.name || '').replace(/^#/, '');
  if (order.cancelledAt) return `Order #${n} was cancelled. Reply 4 if you want to talk to our team about it.`;

  const lines = [];
  const status = FULFILLMENT_TEXT[order.fulfillmentStatus] || 'is being processed';
  lines.push(`Order #${n} ${status}.`);

  const delivered = (order.fulfillments || []).find((f) => f.deliveredAt);
  if (delivered) lines.push(`It was delivered on ${formatDate(delivered.deliveredAt) || 'the date shown on the courier site'}.`);

  for (const f of order.fulfillments || []) {
    for (const t of f.trackingInfo || []) {
      const bits = [];
      if (t.company) bits.push(`Courier: ${t.company}`);
      if (t.number) bits.push(`Tracking number: ${t.number}`);
      if (bits.length) lines.push(bits.join(', ') + '.');
      if (t.url) lines.push(`Track here: ${t.url}`);
    }
  }
  return lines.join('\n');
}

function staffNote(kind, phone, body) {
  const text = String(body || '').replace(/\s+/g, ' ').slice(0, 300);
  return `[${kind}] from ${phone}${text ? `: ${text}` : ''}`;
}

function leadNew(lead) {
  const who = `${lead.name || 'No name'}, +${lead.phone}${lead.company ? `, ${lead.company}` : ''}`;
  return (
    `[New lead ${lead.ref}] ${who}. ${lead.product || 'No item given'}${lead.qty ? `, ${lead.qty} units` : ''}. ` +
    `Source: ${lead.source}.${lead.note ? ` Note: ${lead.note}` : ''}` + formSource(lead)
  );
}

function leadAlert(lead, kind) {
  const label = { hot: 'HOT lead', warm: 'Lead', low: 'Small lead', single: 'Single piece', closed: 'Not interested', stale: 'No reply yet' }[kind] || 'Lead';
  const call = kind === 'hot' ? ' CALL NOW.' : kind === 'warm' || kind === 'stale' ? ' Please call.' : '';
  const who = `${lead.name || 'No name'}, +${lead.phone}${lead.company ? `, ${lead.company}` : ''}`;
  return `[${label} ${lead.ref}] ${who}: ${summary(lead)}.${call}${formSource(lead)}`;
}

module.exports = { T, orderStatus, staffNote, leadNew, leadAlert };
