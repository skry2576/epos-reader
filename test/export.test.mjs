import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { exportFile } from '../web/lib/export.js';

const book = {
  title: 'Море & ветер', author: 'Иван <Петров>', url: 'https://ru.wikisource.org/wiki/Test?a=1&b=2',
  source: 'sample', complete: false
};
const chapters = [
  { title: 'Отъезд', paragraphs: ['Белая ночь.\r\nПарус вдали.', 'Туман & море.'] },
  { title: 'На острове', paragraphs: ['<script>alert("no")</script>\u0000', 'Финал 🏝'] }
];

// Read both sets of ZIP headers independently, checking the exact data against
// zlib's CRC32 and matching every central-directory entry to a local record.
async function unpack(blob) {
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, 'application/epub+zip');
  const bytes = Buffer.from(await blob.arrayBuffer());
  const u32 = at => bytes.readUInt32LE(at), u16 = at => bytes.readUInt16LE(at);
  const end = bytes.length - 22;
  assert.equal(u32(end), 0x06054b50);
  const count = u16(end + 10);
  let directory = u32(end + 16), local = 0;
  assert.equal(directory + u32(end + 12), end);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(u32(directory), 0x02014b50);
    assert.equal(u32(directory + 42), local);
    assert.equal(u32(local), 0x04034b50);
    assert.deepEqual(bytes.subarray(local + 4, local + 30), bytes.subarray(directory + 6, directory + 32));
    assert.equal(u16(local + 8), 0);
    assert.equal(u16(local + 28), 0);
    const length = u16(local + 26);
    const path = bytes.toString('utf8', local + 30, local + 30 + length);
    assert.equal(path, bytes.toString('utf8', directory + 46, directory + 46 + length));
    if (i === 0) assert.equal(path, 'mimetype');
    const start = local + 30 + length;
    const data = bytes.subarray(start, start + u32(local + 18));
    assert.equal(data.length, u32(local + 22));
    assert.equal(crc32(data), u32(local + 14));
    assert.ok(!files.has(path));
    files.set(path, data.toString('utf8'));
    local = start + data.length;
    directory += 46 + length;
  }
  assert.equal(local, u32(end + 16));
  assert.equal(directory, end);
  assert.equal(files.get('mimetype'), 'application/epub+zip');
  return files;
}

function checkCredits(contents) {
  assert.match(contents, /Викитека/);
  assert.match(contents, /CC BY-SA 4\.0/);
  assert.ok(contents.includes('https://creativecommons.org/licenses/by-sa/4.0/'));
  assert.ok(contents.replaceAll('&amp;', '&').includes(book.url));
  assert.match(contents, /общественном достоянии/);
  assert.match(contents, /фрагмент/);
}

test('EPUB 3 has an uncompressed mimetype, matching manifest, spine, navigation and attribution', async () => {
  const files = await unpack(exportFile(book, chapters, 'epub'));
  assert.match(files.get('META-INF/container.xml'), /full-path="EPUB\/book\.opf"/);
  const opf = files.get('EPUB/book.opf');
  assert.match(opf, /version="3\.0" unique-identifier="book-id"/);
  assert.match(opf, /<dc:identifier id="book-id">urn:uuid:[a-f0-9-]{36}<\/dc:identifier>/);
  assert.match(opf, /<dc:title>Море &amp; ветер<\/dc:title>/);
  assert.match(opf, /<dc:creator>Иван &lt;Петров&gt;<\/dc:creator>/);
  assert.match(opf, /<dc:language>ru<\/dc:language>/);
  assert.match(opf, /<meta property="dcterms:modified">[\d-]{10}T[\d:]{8}Z<\/meta>/);
  const manifest = new Map(Array.from(opf.matchAll(/<item id="([^"]+)" href="([^"]+)"/g), m => [m[1], m[2]]));
  assert.equal(manifest.size, files.size - 3);
  for (const path of manifest.values()) assert.ok(files.has('EPUB/' + path));
  const spine = Array.from(opf.matchAll(/<itemref idref="([^"]+)"\/>/g), m => manifest.get(m[1]));
  const nav = files.get('EPUB/nav.xhtml');
  assert.match(nav, /<nav epub:type="toc"/);
  assert.deepEqual(Array.from(nav.matchAll(/<li><a href="([^"]+)"/g), m => m[1]), spine);
  assert.equal(spine.length, 3);
  const [first, second, last] = spine.map(path => files.get('EPUB/' + path));
  assert.match(first, /Белая ночь\.<br\/>Парус вдали\./);
  assert.match(first, /Туман &amp; море\./);
  assert.doesNotMatch(second, /<script>|\x00/);
  assert.match(second, /&lt;script&gt;/);
  assert.match(second, /Финал 🏝/);
  checkCredits(last);
});

test('FB2 contains metadata, separate sections, escaped text, line breaks and attribution', async () => {
  const file = exportFile(book, chapters, 'fb2');
  assert.equal(file.type, 'application/x-fictionbook+xml');
  const xml = await file.text();
  assert.ok(xml.includes('<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"'));
  assert.match(xml, /<book-title>Море &amp; ветер<\/book-title>/);
  assert.match(xml, /<author><nickname>Иван &lt;Петров&gt;<\/nickname><\/author>/);
  assert.equal(xml.match(/<section /g).length, 3);
  assert.match(xml, /<p>Белая ночь\.<\/p>\n<p>Парус вдали\.<\/p>/);
  assert.doesNotMatch(xml, /<script>|\x00/);
  assert.match(xml, /<p>Финал 🏝<\/p>/);
  checkCredits(xml.slice(xml.lastIndexOf('<section ')));
});

test('TXT preserves Cyrillic, verse, literal punctuation and source links', async () => {
  const file = exportFile(book, chapters, 'txt');
  assert.match(file.type, /^text\/plain/);
  const text = await file.text();
  assert.ok(text.startsWith('Море & ветер\r\n\r\nИван <Петров>\r\n\r\nОтъезд'));
  assert.ok(text.includes('Белая ночь.\r\nПарус вдали.\r\n\r\nТуман & море.'));
  assert.ok(text.indexOf('На острове') > text.indexOf('Отъезд'));
  checkCredits(text.slice(text.indexOf('Финал')));
});

test('public domain notice applies to samples only, source URL is required for Wikisource', async () => {
  const wiki = await exportFile({ ...book, source: 'wiki', complete: true }, chapters, 'txt').text();
  assert.match(wiki, /CC BY-SA/);
  assert.doesNotMatch(wiki, /фрагмент|общественном достоянии/);
  const own = await exportFile({ title: 'Своё', source: 'file' }, chapters, 'fb2').text();
  assert.doesNotMatch(own, /Викитека|CC BY-SA/);
  assert.throws(() => exportFile({ ...book, url: 'javascript:alert(0)' }, chapters, 'epub'), /ссылка/);
  assert.throws(() => exportFile(book, [], 'txt'), /Нет текста/);
  assert.throws(() => exportFile(book, chapters, 'pdf'), /EPUB/);
});

test('RusLit and RSD downloads attribute the original author and link the exact repository edition', async () => {
  for (const [source, path, credit] of [
    ['ruslit', 'd0rj/RusLit', 'RusLit'], ['rsd', 'nevmenandr/RSD', 'Борис Орехов']
  ]) {
    const url = 'https://github.com/' + path + '/blob/revision/book.txt';
    const data = { source, title: 'Книга', author: 'Автор', language: 'ru', url };
    const archive = await unpack(exportFile(data, chapters, 'epub'));
    for (const text of [archive.get('EPUB/ch3.xhtml'),
      await exportFile(data, chapters, 'fb2').text(), await exportFile(data, chapters, 'txt').text()]) {
      assert.ok(text.includes(credit));
      assert.ok(text.includes(url));
      assert.ok(text.includes(data.author));
      assert.match(text, /общественном достоянии/);
      assert.doesNotMatch(text, /Викитека|CC BY-SA/);
    }
  }
});
