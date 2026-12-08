'use strict';
// Brand warranty and service links, copied from the Warranty and Service Centers page on our website.
// Tracking parameters are removed from the links so they stay short and clean for WhatsApp.

const BRANDS = [
  { name: 'boAt', re: /\bboat\b|\bairdopes?\b|\brockerz\b|\bbassheads\b|\bstone\b|\bavante\b/i, link: 'https://warrantyboatlifestyled2d.apps.ap-3a.mendixcloud.com/#/ClaimWarranty' },
  { name: 'Noise', re: /\bnoise\b|\bcolorfit\b|\bbuds\b/i, link: 'https://help.gonoise.com/pages/register-your-complaint' },
  { name: 'Fire-Boltt', re: /\bfire[\s-]?bolt+\b|\bfireboltt\b/i, link: 'https://www.fireboltt.com/pages/support?register-complaints' },
  { name: 'Mivi', re: /\bmivi\b/i, link: 'https://www.mivi.in/pages/warranty-guidelines' },
  { name: 'Portronics', re: /\bportronics\b/i, link: 'https://www.portronics.com/pages/warranty-registration' },
  { name: 'Saregama Carvaan', re: /\bsaregama\b|\bcarvaan\b/i, link: 'https://www.saregama.com/static/raise_query' },
  { name: 'Toreto', re: /\btoreto\b/i, link: 'https://toreto.in/pages/warranty-policy' },
  { name: 'Aiwa', re: /\baiwa\b/i, phone: '1800 102 9936' },
  { name: 'Qubo', re: /\bqubo\b/i, phone: '1800 572 5757' },
  { name: 'Marshall', re: /\bmarshall\b/i, phone: '1800 111 786' },
  { name: 'Amazon', re: /\b(amazon|alexa|echo|fire\s?tv|firestick|kindle)\b/i, link: 'https://www.amazon.in/devicesupport', phone: '1800 1200 9011' },
];

function find(text) {
  const t = String(text || '');
  return BRANDS.find((b) => b.re.test(t)) || null;
}

/** One short human line with the brand's own service route. */
function line(b) {
  if (!b) return '';
  if (b.link && b.phone) return `For ${b.name}, you can register it here: ${b.link} or call their toll free number ${b.phone}.`;
  if (b.link) return `For ${b.name}, you can register the complaint or warranty claim here: ${b.link}`;
  return `For ${b.name}, please call their toll free number ${b.phone}, they will guide you.`;
}

const ASK = 'Which brand is it sir, boAt, Noise, Fire-Boltt or something else? I will send you the right service link.';

module.exports = { BRANDS, find, line, ASK };
