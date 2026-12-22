import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { importPdf } from '../web/lib/pdf.js';

// Resolve the same two vendor URLs as the server, without an HTTP server or DOM.
const hook = registerHooks({
  resolve(specifier, context, resolve) {
    if (/^\/vendor\/pdf(?:\.worker)?\.min\.mjs$/.test(specifier)) {
      return resolve('pdfjs-dist/legacy/build/' + specifier.split('/').pop(), context);
    }
    return resolve(specifier, context);
  }
});
after(() => hook.deregister());

// Build a real PDF in memory with a small Unicode map for Cyrillic. All streams
// and offsets in the file are ASCII, including the hexadecimal text operands.
const stream = body => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
const unicode = text => Buffer.from('\ufeff' + text, 'utf16le').swap16().toString('hex');
function line(y, text, x = 50, size = 12) {
  const encoded = Buffer.from([...text].map(char => {
    if (char === '—') return 192;
    if (char === 'ё') return 193;
    if (char === '¤') return 194; // Synthetic glyph expanding into 64 characters.
    const code = char.charCodeAt(0);
    return code < 128 ? code : 128 + code - 0x410;
  })).toString('hex');
  return `BT /F1 ${size} Tf ${x} ${y} Td <${encoded}> Tj ET\n`;
}
function pdf(pages, title = '', author = '') {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => (7 + i * 2) + ' 0 R').join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 4 0 R >>',
    stream(`begincmap
1 begincodespacerange
<00> <FF>
endcodespacerange
2 beginbfrange
<20> <7E> <0020>
<80> <BF> <0410>
endbfrange
3 beginbfchar
<C0> <2014>
<C1> <0451>
<C2> <${'0078'.repeat(64)}>
endbfchar
endcmap`),
    `<< /Title <${unicode(title)}> /Author <${unicode(author)}> >>`
  ];
  for (const page of pages) {
    objects.push(stream(page));
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
  }
  let body = '%PDF-1.7\n';
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  objects.forEach((object, index) => {
    xref += String(body.length).padStart(10, '0') + ' 00000 n \n';
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${body.length}\n%%EOF\n`;
  return new File([body, xref, trailer], 'Ночная смена.PDF');
}

test('reads Cyrillic text with PDF.js, joins wrapped words and removes page numbers', async () => {
  const reports = [];
  const file = pdf([
    line(720, 'Глава первая', 150, 18) +
    line(690, 'На улице лежал све-') + line(675, 'жий снег.') +
    line(660, '— Привет!') + line(645, '— Здравствуй!') +
    line(600, 'Уходил последний') + line(20, '1'),
    line(775, '2') + line(710, 'поезд.') +
    line(670, 'Глава 2. Рассвет', 120, 18) + line(630, 'Всё прошло.') +
    line(600, 'Эпилог') + line(570, 'Конец.')
  ], 'Зимнее утро', 'Пётр Иванов');
  const book = await importPdf(file, text => reports.push(text));
  assert.deepEqual(book, {
    title: 'Зимнее утро', author: 'Пётр Иванов',
    chapters: [
      { title: 'Глава первая', paragraphs: ['На улице лежал свежий снег.', '— Привет!', '— Здравствуй!', 'Уходил последний поезд.'] },
      { title: 'Глава 2. Рассвет', paragraphs: ['Всё прошло.'] },
      { title: 'Эпилог', paragraphs: ['Конец.'] }
    ]
  });
  assert.match(reports.at(-1), /2 \/ 2/);
});

test('recognizes untitled PDFs, blank pages, indents and standalone Roman numerals', async () => {
  const book = await importPdf(pdf(['', line(700, 'I') + line(660, 'С утра шёл дождь.') +
    line(645, 'Стемнело.', 85) + line(615, 'II') + line(570, 'Взошла луна.')], 'Untitled'));
  assert.equal(book.title, 'Ночная смена');
  assert.equal(book.author, 'Автор не указан');
  assert.deepEqual(book.chapters, [
    { title: 'I', paragraphs: ['С утра шёл дождь.', 'Стемнело.'] },
    { title: 'II', paragraphs: ['Взошла луна.'] }
  ]);
});

test('splits long PDF chapters within the reader limits without losing text', async () => {
  const text = 'This is a line with some text. '.repeat(2).trim();
  const page = Array.from({ length: 50 }, (_, i) => line(750 - 14 * i, text, 50, 10)).join('');
  const book = await importPdf(pdf(Array(30).fill(page)));
  assert.ok(book.chapters.length > 1);
  for (const chapter of book.chapters) {
    assert.ok(chapter.paragraphs.join('\n').length <= 80_000);
    assert.ok(chapter.paragraphs.length <= 2000);
  }
  assert.equal(book.chapters.flatMap(c => c.paragraphs).join(' '), Array(1500).fill(text).join(' '));
});

test('shows actionable Russian errors for invalid, image-only and oversized PDFs', async () => {
  await assert.rejects(importPdf(new File([], 'empty.pdf')), /пуст/);
  await assert.rejects(importPdf(new File(['wrong format'], 'text.pdf')), /прочитать PDF/);
  await assert.rejects(importPdf(new File(['%PDF-1.4\n%%%'], 'broken.pdf')), /прочитать PDF/);
  await assert.rejects(importPdf(pdf(['0 0 4 5 re f', line(30, '2')])), /нет доступного текста/);
  await assert.rejects(importPdf({ size: 25 * 1024 * 1024 + 1 }), /25 МБ/);
  await assert.rejects(importPdf(pdf(Array(1501).fill(''))), /1500 страниц/);
});

test('cancels the text stream if a compact PDF expands past four million characters', async () => {
  const page = Array.from({ length: 500 }, (_, i) => line(710 - 1.2 * i, '¤'.repeat(80), 50, 1)).join('');
  await assert.rejects(importPdf(pdf([page, page])), /4 млн знаков/);
});

test('the app retains a two-page scanned PDF for the page viewer',async()=>{
 const file=pdf(['0 1 12 3 re f','0 0 4 5 re f'],'Скан')
 const parsed=await importPdf(file,undefined,{scans:true})
 assert.equal(parsed.chapters[0].kind,'pdf')
 assert.equal(parsed.chapters[0].pages,2)
 assert.equal(parsed.chapters[0].file,file)
})
