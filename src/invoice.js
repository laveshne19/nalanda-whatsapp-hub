'use strict';

// Builds a PDF copy of the order invoice from the Shopify order (read only).
const PDFDocument = require('pdfkit');

const rs = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
};

/**
 * @param {object} inv invoice data from shopify.lookupOrder
 * @param {{name?:string, gstin?:string, address?:string}} seller
 * @returns {Promise<Buffer>}
 */
function buildInvoicePdf(inv, seller = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(18).text(seller.name || 'Nalanda Enterprises');
    doc.font('Helvetica').fontSize(9);
    if (seller.address) doc.text(seller.address);
    if (seller.gstin) doc.text('GSTIN: ' + seller.gstin);
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(14).text('Invoice');
    doc.font('Helvetica').fontSize(10).text(`Order ${inv.name}    Date: ${day(inv.date)}`);
    doc.moveDown(0.6);

    const y0 = doc.y;
    const block = (title, a, x) => {
      doc.font('Helvetica-Bold').fontSize(10).text(title, x, y0, { width: 240 });
      doc.font('Helvetica').fontSize(10);
      if (a) {
        if (a.name) doc.text(a.name, x, doc.y, { width: 240 });
        for (const l of a.lines) doc.text(l, x, doc.y, { width: 240 });
      }
    };
    block('Bill to', inv.billTo, 40);
    const leftEnd = doc.y;
    block('Ship to', inv.shipTo, 310);
    doc.y = Math.max(leftEnd, doc.y) + 14;

    const cols = [40, 330, 380, 465]; // item, qty, rate, amount
    let y = doc.y;
    doc.rect(40, y - 3, 515, 18).fill('#eeeeee');
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(10);
    doc.text('Item', cols[0] + 3, y, { width: 280 });
    doc.text('Qty', cols[1], y, { width: 40, align: 'right' });
    doc.text('Rate', cols[2], y, { width: 75, align: 'right' });
    doc.text('Amount', cols[3], y, { width: 90, align: 'right' });
    y += 22;
    doc.font('Helvetica').fontSize(10);
    for (const it of inv.items) {
      const h = doc.heightOfString(it.name, { width: 280 });
      if (y + h > 740) { doc.addPage(); y = 40; }
      doc.text(it.name, cols[0] + 3, y, { width: 280 });
      doc.text(String(it.qty), cols[1], y, { width: 40, align: 'right' });
      doc.text(rs(it.unit), cols[2], y, { width: 75, align: 'right' });
      doc.text(rs(it.total), cols[3], y, { width: 90, align: 'right' });
      y += Math.max(h, 12) + 6;
    }
    doc.moveTo(40, y).lineTo(555, y).strokeColor('#bbbbbb').stroke();
    y += 8;
    const line = (label, v, bold) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10);
      doc.text(label, 300, y, { width: 160, align: 'right' });
      doc.text(rs(v), cols[3], y, { width: 90, align: 'right' });
      y += bold ? 20 : 15;
    };
    line('Subtotal', inv.subtotal);
    if (inv.shipping) line('Shipping', inv.shipping);
    const tl = inv.taxLines.filter((t) => t.amount);
    if (tl.length) for (const t of tl) line(`${t.title}${t.rate ? ` ${(t.rate * 100).toFixed(t.rate * 100 % 1 ? 1 : 0)}%` : ''}`, t.amount);
    else if (inv.tax) line('Tax', inv.tax);
    line('Total', inv.total, true);
    if (inv.taxesIncluded) {
      doc.font('Helvetica').fontSize(8).fillColor('#555').text('Prices include tax.', 40, y, { width: 515, align: 'right' });
    }
    doc.fillColor('#555').font('Helvetica').fontSize(8).text('This is a computer generated copy of your order invoice.', 40, 790, { width: 515, align: 'center' });
    doc.end();
  });
}

module.exports = { buildInvoicePdf };
