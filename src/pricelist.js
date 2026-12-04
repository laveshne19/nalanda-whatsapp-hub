'use strict';

// Wholesale price list (PDF) from a list of items: name, price including GST, stock.
// Built from the daily boAt stock taken from Zoho Books. Plain pdfkit, no outside service.
const PDFDocument = require('pdfkit');

const inr = (n) => 'Rs. ' + Math.round(n).toLocaleString('en-IN');

function tidy(name) {
  let n = String(name || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.replace(/^boat\s*/i, '');
  n = n.toLowerCase().replace(/\b([a-z])([a-z]*)/g, (m, a, b) => (b.length <= 1 && /^(tws|anc|usb|led|pb|enx|ipx|gan|ii)$/i.test(m) ? m.toUpperCase() : a.toUpperCase() + b));
  n = n.replace(/\b(Tws|Anc|Usb|Led|Pb\d*|Enx|Gan|Fc|Rgb|Hd|Uhd|Pro|Pd)\b/g, (m) => m.toUpperCase().replace(/^PRO$/, 'Pro'));
  return 'boAt ' + n;
}

function stockText(q) {
  if (q >= 50) return 'Available';
  if (q >= 10) return 'Available';
  return `Few left (${q})`;
}

/**
 * @param {{name:string, rate:number, stock:number}[]} rows
 * @param {{title?:string, asof:string, seller?:string}} opt
 * @returns {Promise<Buffer>}
 */
function buildPricelistPdf(rows, opt) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const list = rows
      .filter((r) => r.stock > 0 && r.rate > 0)
      .map((r) => ({ n: tidy(r.name), rate: r.rate, stock: r.stock }))
      .sort((a, b) => a.n.localeCompare(b.n));

    const head = () => {
      doc.font('Helvetica-Bold').fontSize(16).fillColor('#0b6b50').text(opt.title || 'boAt Wholesale Price List', 36, 36);
      doc.font('Helvetica').fontSize(9).fillColor('#444').text(`${opt.seller || 'Nalanda Enterprises, Chandigarh'}   |   Stock and prices as on ${opt.asof}   |   Prices include GST`, 36, 58);
      doc.moveTo(36, 74).lineTo(559, 74).strokeColor('#0b6b50').stroke();
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#000');
      doc.text('#', 36, 82, { width: 24 });
      doc.text('Item', 62, 82, { width: 330 });
      doc.text('Price', 396, 82, { width: 70, align: 'right' });
      doc.text('Stock', 480, 82, { width: 79, align: 'right' });
      doc.moveTo(36, 96).lineTo(559, 96).strokeColor('#bbbbbb').stroke();
      return 102;
    };

    let y = head();
    list.forEach((r, i) => {
      const h = doc.heightOfString(r.n, { width: 330, fontSize: 9 });
      if (y + h > 790) { doc.addPage(); y = head(); }
      if (i % 2 === 0) doc.rect(36, y - 2, 523, h + 4).fill('#f4f8f6');
      doc.font('Helvetica').fontSize(9).fillColor('#111');
      doc.text(String(i + 1), 36, y, { width: 24 });
      doc.text(r.n, 62, y, { width: 330 });
      doc.text(inr(r.rate), 396, y, { width: 70, align: 'right' });
      doc.fillColor(r.stock < 10 ? '#b45309' : '#0b6b50').text(stockText(r.stock), 480, y, { width: 79, align: 'right' });
      y += h + 5;
    });
    doc.font('Helvetica').fontSize(8).fillColor('#555').text('Stock moves fast, please confirm before ordering. To order, reply on WhatsApp with the item and quantity.', 36, Math.min(y + 12, 805), { width: 523 });
    doc.end();
  });
}

module.exports = { buildPricelistPdf, tidy };
