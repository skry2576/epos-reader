// All exports are generated on the device from the same plain text as the reader.
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n';
const EPUB = 'application/epub+zip';
const LICENSE = 'https://creativecommons.org/licenses/by-sa/4.0/';
const clean = s => String(s ?? '').replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '');
const label = s => clean(s).replace(/\s+/g, ' ').trim();
const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

function provenance(book) {
  let page;
  try { page = new URL(book.url); } catch { /* Local files have no source URL. */ }
  const sources={rutor:['https://rutor.info','RuTor'],booktracker:['https://booktracker.org','Книжный трекер'],
    nnm:['https://nnmclub.to','NNM-Club'],ddgroup:['https://ddgroupclub.win','DDGroupClub'],
    flibusta:['https://flibusta.is','Флибуста'],
    academic:['https://academictorrents.com','Academic Torrents'],coollib:['https://coollib.net','КулЛиб'],dracor:['https://dracor.org','DraCor · CC0'],gutenberg:['https://www.gutenberg.org','Project Gutenberg'],
    ramzes:['https://ramzeslibrary.com','Библиотека «Рамзес»'],wolne:['https://wolnelektury.pl','Wolne Lektury']};
  if (Object.hasOwn(sources,book.source)) {
    const [host,name]=sources[book.source];
    if(page?.origin!==host||page.username||page.password)throw Error('Проверьте источник книги.');
    return {title:'Источник текста',url:page.href,paragraphs:[
      label(book.author)+' · '+label(book.title),{text:name,href:page.href}
    ]};
  }
  if (book.source === 'pushdom') {
    const url = 'https://doi.org/10.31860/openlit-2020.10-C004';
    return { title: 'Источник текста', url, paragraphs: [
      label(book.author) + '. «' + label(book.title) + '».',
      { text: 'Пушкинский Дом. Корпус нарративной прозы XIX века (CC0)', href: url }
    ] };
  }
  if (['archiveopen','iatorrent','openlibrary'].includes(book.source)) {
    const fromOL = book.source === 'openlibrary';
    if (page?.origin !== (fromOL ? 'https://openlibrary.org' : 'https://archive.org') || page.username || page.password) {
      throw new Error('Для экспорта нужна ссылка на издание в Internet Archive.');
    }
    return { title: 'Источник текста', url: page.href, paragraphs: [
      label(book.author) + '. «' + label(book.title) + '».',
      { text: fromOL ? 'Open Library' : 'Internet Archive', href: page.href },
      ...(book.readUrl?.endsWith('_djvu.txt') ? ['Текст распознан со скана. Возможны опечатки.'] : []),
      'Данные об издании и правах указаны на странице источника.'
    ] };
  }
  if (book.source === 'ruslit' || book.source === 'rsd') {
    const name = book.source === 'rsd' ? 'Русский стилеметрический датасет. Борис Орехов' : 'RusLit';
    if (page?.origin !== 'https://github.com' || page.username || page.password) {
      throw new Error('Для экспорта нужна ссылка на исходный текст.');
    }
    return {
      title: 'Источник и условия использования',
      url: page.href,
      paragraphs: [
        label(book.author) + '. «' + label(book.title) + '».',
        { text: name, href: page.href },
        'Оригинальный текст произведения находится в общественном достоянии.',
        'Читалка «Эпос» преобразовала текст в электронное издание и добавила деление на разделы.'
      ]
    };
  }
  const wiki = page && /(^|\.)wikisource\.org$/.test(page.hostname);
  if (!wiki && !['wiki', 'sample'].includes(book.source)) return null;
  if (!wiki || page.protocol !== 'https:' || page.username || page.password) {
    if (book.pageTitle) page = new URL('https://ru.wikisource.org/wiki/' + encodeURIComponent(book.pageTitle));
    else if (Number.isSafeInteger(book.pageid)) page = new URL('https://ru.wikisource.org/?curid=' + book.pageid);
    else throw new Error('Для экспорта нужна ссылка на страницу Викитеки.');
  }
  const paragraphs = [
    { text: 'Викитека · ' + label(book.title), href: page.href },
    'Список участников доступен в истории правок страницы произведения.',
  ];
  if (book.id === 'odyssey') paragraphs.push('Перевод Василия Жуковского.');
  if (book.id === 'iliad') paragraphs.push('Перевод Николая Гнедича.');
  if (book.source === 'sample') paragraphs.push('Оригинальный текст произведения находится в общественном достоянии.');
  paragraphs.push('Редакторский вклад и разметка участников Викитеки доступны на условиях лицензии CC BY-SA 4.0.',
    { text: 'Условия лицензии CC BY-SA 4.0', href: LICENSE },
    'Читалка «Эпос» преобразовала исходную разметку в текст с делением на главы и абзацы.');
  if (book.complete === false) paragraphs.push('В издание включён фрагмент произведения.');
  return { title: 'Источник и условия использования', paragraphs, url: page.href };
}

function txt({ title, author, sections }) {
  const parts = [title, author];
  for (const chapter of sections) {
    parts.push(chapter.title);
    for (const p of chapter.paragraphs) parts.push(typeof p === 'string' ? p : p.text + '\n' + p.href);
  }
  return new Blob(['\ufeff', parts.join('\n\n').replaceAll('\n', '\r\n'), '\r\n'], { type: 'text/plain;charset=utf-8' });
}

function paragraph(p, fb2) {
  if (typeof p !== 'string') {
    return `<p><a ${fb2 ? 'l:href' : 'href'}="${escape(p.href)}">${escape(p.text)}</a></p>`;
  }
  if (!fb2) return '<p>' + escape(p).replaceAll('\n', '<br/>') + '</p>';
  return p.split('\n').map(line => line ? '<p>' + escape(line) + '</p>' : '<empty-line/>').join('\n');
}

function fb2({ title, author, language, uid, date, source, sections }) {
  const day = date.toISOString().slice(0, 10);
  const head = XML + `<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description>
<title-info>
  <genre>unrecognised</genre>
  <author><nickname>${escape(author)}</nickname></author>
  <book-title>${escape(title)}</book-title>
  <lang>${language}</lang>
</title-info>
<document-info>
  <author><nickname>Эпос</nickname></author>
  <program-used>Эпос</program-used>
  <date value="${day}">${day}</date>
  ${source ? '<src-url>' + escape(source.url) + '</src-url>' : ''}
  <id>${uid}</id>
  <version>1.0</version>
</document-info>
</description>
<body>\n`;
  const body = sections.map(({ title, paragraphs }, index) =>
    `<section id="ch${index + 1}"><title><p>${escape(title)}</p></title>\n` +
    paragraphs.map(p => paragraph(p, true)).join('\n') + '\n</section>\n');
  return new Blob([head, ...body, '</body></FictionBook>'], { type: 'application/x-fictionbook+xml' });
}

// ZIP store (method 0). The first entry must be the exact uncompressed mimetype
// string with no header extras, BOM, or whitespace (EPUB 3.3, section 4.3.3).
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function zip(entries, date) {
  const encoder = new TextEncoder(), files = [], directory = [];
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  let offset = 0, directorySize = 0;
  for (const [path, text] of entries) {
    const name = encoder.encode(path), data = encoder.encode(text);
    let checksum = 0xffffffff;
    for (let i = 0; i < data.length; i++) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ data[i]) & 255];
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, checksum ^ 0xffffffff, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    files.push(local, name, data);

    const record = new DataView(new ArrayBuffer(46));
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    new Uint8Array(record.buffer, 6, 26).set(new Uint8Array(local.buffer, 4));
    record.setUint32(42, offset, true);
    directory.push(record, name);
    directorySize += record.byteLength + name.length;
    offset += local.byteLength + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end], { type: EPUB });
}

function epub({ title, author, language, uid, date, source, sections }) {
  const pages = sections.map(({ title, paragraphs }, i) => ({
    id: 'ch' + (i + 1), title: escape(title), paragraphs
  }));
  const xhtml = (heading, content) => XML + `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${language}" lang="${language}">
<head><title>${heading}</title><link rel="stylesheet" type="text/css" href="book.css"/></head>
<body>${content}</body>
</html>`;
  const container = XML + `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const packageXml = XML + `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:identifier id="book-id">urn:uuid:${uid}</dc:identifier>
  <dc:title>${escape(title)}</dc:title>
  <dc:creator>${escape(author)}</dc:creator>
  <dc:language>${language}</dc:language>
  ${source ? '<dc:source>' + escape(source.url) + '</dc:source>' : ''}
  <meta property="dcterms:modified">${date.toISOString().slice(0, 19)}Z</meta>
</metadata>
<manifest>
  <item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  <item id="style" href="book.css" media-type="text/css"/>
  ${pages.map(p => `<item id="${p.id}" href="${p.id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n  ')}
</manifest>
<spine>
  <itemref idref="toc" linear="no"/>
  ${pages.map(p => `<itemref idref="${p.id}"/>`).join('\n  ')}
</spine>
</package>`;
  const nav = xhtml('Содержание', `<h1>${escape(title)}</h1><p>${escape(author)}</p>
<nav epub:type="toc" id="toc"><h2>Содержание</h2><ol>
${pages.map(p => `<li><a href="${p.id}.xhtml">${p.title}</a></li>`).join('\n')}
</ol></nav>`);
  const css = 'body{line-height:1.5} h1,h2{line-height:1.25} h1{font-size:1.5em} p{margin:0.6em 0} li{margin:0.4em 0}';
  return zip([
    ['mimetype', EPUB], ['META-INF/container.xml', container], ['EPUB/book.opf', packageXml],
    ['EPUB/nav.xhtml', nav], ['EPUB/book.css', css],
    ...pages.map(p => ['EPUB/' + p.id + '.xhtml', xhtml(p.title,
      '<h1>' + p.title + '</h1>\n' + p.paragraphs.map(text => paragraph(text, false)).join('\n'))])
  ], date);
}

function uuid() {
  // randomUUID may be unavailable when previewing over HTTP on the local network.
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (byte, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') +
    byte.toString(16).padStart(2, '0')).join('');
}

export function exportFile(book, chapters, format) {
  if (!['epub', 'fb2', 'txt'].includes(format)) throw new Error('Выберите EPUB, FB2 или TXT.');
  if (!Array.isArray(chapters) || !chapters.length) throw new Error('Нет текста для скачивания.');
  if (chapters.length > 5000) throw new Error('Слишком много глав для экспорта.');
  const sections = chapters.map((chapter, i) => ({
    title: label(chapter.title) || 'Глава ' + (i + 1),
    paragraphs: chapter.paragraphs.map(clean)
  })).filter(section => section.paragraphs.some(p => p.trim()));
  if (!sections.length) throw new Error('Нет текста для скачивания.');
  const source = provenance(book);
  if (source) sections.push(source);
  const data = {
    title: label(book.title) || 'Без названия', author: label(book.author) || 'Автор не указан',
    language: /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(book.language) ? book.language : 'ru',
    sections, source, date: new Date(), uid: uuid()
  };
  return { epub, fb2, txt }[format](data);
}
