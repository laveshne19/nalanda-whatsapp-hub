'use strict';
// Reads what a customer sent as a picture or file, so the chat can understand it.
//   pictures  : tesseract OCR (text on screenshots, bills, lists, product boxes). If an ANTHROPIC_API_KEY is set,
//               a vision model also describes pictures that have no readable words (product photos, damage).
//   PDF       : text layer via pdftotext (poppler)
//   Excel/CSV : the first rows, as plain text
// Every step is best effort: it returns '' when nothing could be read and never throws.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const MAX_TEXT = 1200;

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 45000, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout) => resolve(err ? '' : String(stdout || '')));
  });
}

function tmpFile(ext) {
  return path.join(os.tmpdir(), `media-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
}

const clean = (s) =>
  String(s || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

async function ocrImage(buf) {
  let png = buf;
  try {
    const sharp = require('sharp');
    const meta = await sharp(buf).metadata();
    const w = meta.width || 0;
    const target = w && w < 1000 ? 1600 : w > 2400 ? 2400 : w || 1600;
    png = await sharp(buf).rotate().resize({ width: target }).greyscale().normalise().png().toBuffer();
  } catch {
    // use the original bytes
  }
  const file = tmpFile('.png');
  try {
    fs.writeFileSync(file, png);
    let text = clean(await run('tesseract', [file, 'stdout', '-l', 'eng', '--psm', '6']));
    if (text.replace(/\W/g, '').length < 12) text = clean(await run('tesseract', [file, 'stdout', '-l', 'eng', '--psm', '11']));
    return text;
  } catch {
    return '';
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

async function readPdf(buf) {
  const file = tmpFile('.pdf');
  try {
    fs.writeFileSync(file, buf);
    return clean(await run('pdftotext', ['-layout', '-l', '3', file, '-']));
  } catch {
    return '';
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

async function readSheet(buf, name) {
  try {
    if (/\.csv$/i.test(name || '')) return clean(buf.toString('utf8').split('\n').slice(0, 40).join('\n'));
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets[0];
    if (!ws) return '';
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n > 40) return;
      const cells = row.values.slice(1).map((v) => (v && typeof v === 'object' ? v.result || v.text || '' : v == null ? '' : v));
      rows.push(cells.join(' | '));
    });
    return clean(rows.join('\n'));
  } catch {
    return '';
  }
}

/** One short line saying what a picture without words shows. Only when a vision key is configured. */
async function describePicture(buf, mimetype, vision, fetchImpl) {
  if (!vision || !vision.key) return '';
  try {
    const res = await (fetchImpl || fetch)('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': vision.key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: vision.model || 'claude-sonnet-5-5',
        max_tokens: 160,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: /^image\/(png|jpeg|gif|webp)$/.test(mimetype || '') ? mimetype : 'image/jpeg', data: buf.toString('base64') } },
              { type: 'text', text: 'A customer sent this picture on WhatsApp to an electronics and gifting distributor in India. In one short plain line say what it shows: product, brand and model if visible, any visible damage or problem. Do not guess what you cannot see.' },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) return '';
    const j = await res.json();
    const t = j && Array.isArray(j.content) ? j.content.map((c) => c.text || '').join(' ') : '';
    return clean(t).slice(0, 300);
  } catch {
    return '';
  }
}

/**
 * buf: file bytes. info: { type, mimetype, filename }. opts: { vision: {key, model}, fetchImpl }.
 * Returns { text, kind } where kind is 'words' (read from the file), 'photo' (described) or ''.
 */
async function readMedia(buf, info = {}, opts = {}) {
  if (!buf || !buf.length) return { text: '', kind: '' };
  const mime = String(info.mimetype || '').toLowerCase();
  const name = String(info.filename || '');
  let text = '';
  if (/pdf/.test(mime) || /\.pdf$/i.test(name)) text = await readPdf(buf);
  else if (/spreadsheet|excel|csv/.test(mime) || /\.(xlsx|csv)$/i.test(name)) text = await readSheet(buf, name);
  else if (/^image\//.test(mime) || info.type === 'image' || info.type === 'sticker' || !mime) {
    text = await ocrImage(buf);
    if (text.replace(/\W/g, '').length < 12) {
      const d = await describePicture(buf, mime, opts.vision, opts.fetchImpl);
      return d ? { text: d, kind: 'photo' } : { text: '', kind: '' };
    }
  }
  text = text.slice(0, MAX_TEXT);
  return text.replace(/\W/g, '').length >= 8 ? { text, kind: 'words' } : { text: '', kind: '' };
}

module.exports = { readMedia, ocrImage, readPdf, readSheet, describePicture };
