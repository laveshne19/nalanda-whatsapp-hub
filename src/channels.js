'use strict';

// Where a lead came from, written on every alert to the team so they know which number or website
// to call back from. Numbers and the site name can be changed with environment variables.
const MAIN = process.env.MAIN_NUMBER_LABEL || '+91 91151 13331';
const GIFTING = process.env.GIFTING_NUMBER_LABEL || '+91 91155 13366';
const GIFTING_SITE = process.env.GIFTING_SITE || 'corporategiftingindia.co';

/** Added to the end of a staff alert, depending on which WhatsApp number the customer wrote to. */
function via(deps) {
  return deps && deps.channel === 'gifting'
    ? ` [Source: ${GIFTING_SITE}, customer wrote on WhatsApp ${GIFTING}. Call back from the ${GIFTING} line.]`
    : ` [Source: WhatsApp ${MAIN}, Nalanda Enterprises.]`;
}

/** For leads that came from a website form: we message them from the main number. */
function formSource(lead) {
  return ` [Source: website enquiry form (${(lead && lead.source) || 'website'}). We chat with them on WhatsApp ${MAIN}.]`;
}

module.exports = { MAIN, GIFTING, GIFTING_SITE, via, formSource };
