'use strict';

// Where a lead came from, written on every alert to the team so they know which number or website
// to call back from. Numbers and the site name can be changed with environment variables.
const MAIN = process.env.MAIN_NUMBER_LABEL || '+91 91151 13331';
const GIFTING = process.env.GIFTING_NUMBER_LABEL || '+91 91155 13366';
const GIFTING2 = process.env.GIFTING2_NUMBER_LABEL || '+91 91155 13336';
const GIFTING_SITE = process.env.GIFTING_SITE || 'corporategiftingindia.co';
const GIFTING_SITE_2 = process.env.GIFTING_SITE_2 || 'giftingsolutions.in';

/** Added to the end of a staff alert, depending on which WhatsApp number the customer wrote to. */
function via(deps, chatId) {
  const second = Boolean(deps && deps.line === 'gifting2');
  const site = (deps && deps.state && deps.state.data && deps.state.data.giftSite && deps.state.data.giftSite[chatId]) || (second ? GIFTING_SITE_2 : `${GIFTING_SITE} or ${GIFTING_SITE_2} (customer did not say which)`);
  const line = second ? GIFTING2 : GIFTING;
  return deps && deps.channel === 'gifting'
    ? ` [Source: ${site}, customer wrote on WhatsApp ${line}. Call back from the ${line} line.]`
    : ` [Source: WhatsApp ${MAIN}, Nalanda Enterprises.]`;
}

/** For leads that came from a website form: we message them from the main number. */
function formSource(lead) {
  return ` [Source: website enquiry form (${(lead && lead.source) || 'website'}). We chat with them on WhatsApp ${MAIN}.]`;
}

module.exports = { MAIN, GIFTING, GIFTING2, GIFTING_SITE, GIFTING_SITE_2, via, formSource };
