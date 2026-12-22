import {archive} from './zip.js'
import {MAX_BOOK} from './formats.js'
import {rtfText} from './rtf.js'
const MB = 1024 * 1024;
const large = 'Слишком большая книга. Выберите файл до 64 МБ с текстом до 4 млн знаков.';
const damaged = 'Не удалось прочитать EPUB. Проверьте, что файл не повреждён.';
const protectedBook = 'Эта книга защищена. Выберите файл без DRM.';
const fail = message => { throw new Error(message); };
const clean = text => (text || '').replace(/\s+/g, ' ').trim();
const all = (node, tag) => node ? Array.from(node.getElementsByTagNameNS('*', tag)) : [];
const first = (node, tag) => node?.getElementsByTagNameNS('*', tag)[0];
const label = (node, tag) => clean(first(node, tag)?.textContent).slice(0, 240);

function decode(bytes) {
  const head = new TextDecoder().decode(bytes.subarray(0, 200));
  let encoding = head.match(/^\s*<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i)?.[1];
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  try {
    return new TextDecoder(encoding || 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

function xml(bytes) {
  let text = decode(bytes);
  if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(text)) fail('Документ содержит неподдерживаемые XML-объявления.');
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '<' && ++count > 240000) fail(large);
  }
  const names = { nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»', shy: '' };
  text = text.replace(/<!DOCTYPE[^>]*>|<\?xml-stylesheet[^>]*>/ig, '')
    .replace(/&(nbsp|mdash|ndash|hellip|laquo|raquo|shy);/g, (_, name) => names[name]);
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (first(doc, 'parsererror')) fail('Не удалось разобрать разметку книги. Попробуйте другое издание.');
  return doc.documentElement;
}

function makeBook(filename) {
  const book = { title: clean(filename.replace(/\.[^.]+$/, '')).slice(0, 240) || 'Без названия',
    author: 'Автор не указан', chapters: [] };
  let count = 0, length = 0;
  function add(title, paragraphs) {
    if (!paragraphs.length) return;
    count += paragraphs.length;
    for (const p of paragraphs) length += p.length;
    if (length > 4000000 || count > 80000) fail(large);
    // The reader lays out one chapter at a time. Keep unusually long chapters
    // bounded even if a TXT has no line breaks or an EPUB has a single spine item.
    const maxChars = 80000, maxParagraphs = 2000;
    const heading = clean(title).slice(0, 200);
    let group = [], size = 0, part = 0;
    function finish() {
      if (!group.length) return;
      if (book.chapters.length >= 1000) fail(large);
      part++;
      book.chapters.push({
        title: part === 1 || !heading ? heading : heading + ' · ' + part,
        paragraphs: group
      });
      group = [];
      size = 0;
    }
    for (let p of paragraphs) {
      if (size + p.length + Number(group.length > 0) > maxChars || group.length >= maxParagraphs) finish();
      while (p.length > maxChars) {
        const space = p.lastIndexOf(' ', maxChars - 1);
        let cut = space > maxChars * 0.75 ? space + 1 : maxChars;
        if (/[\ud800-\udbff]/.test(p[cut - 1])) cut--;
        group.push(p.slice(0, cut));
        finish();
        p = p.slice(cut);
      }
      if (p) { size += p.length + Number(group.length > 0); group.push(p); }
    }
    finish();
  }
  return { book, add };
}

function readTxt(bytes, { add }) {
  const text = decode(bytes);
  if (text.length > 4200000) fail(large);
  if (/[\x00-\x08\x0b\x0e-\x1f]/.test(text)) fail('Нужен обычный текстовый файл TXT.');
  let title = '', part = '', paragraphs = [];
  const headings = /^(?:(?:глава|часть|книга|том|chapter|part)\s+(?:[0-9ivxlcdm]+|[а-яё]+(?:ая|ья|ой|ий|ый))|пролог|эпилог|предисловие|введение|заключение|prologue|epilogue)(?:[.:]|$|\s+[–—-])/i;
  const roman = /^(?=[IVXLCDM])M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})\.?$/;
  for (const match of text.matchAll(/[^\r\n]+/g)) {
    const line = clean(match[0]);
    if (!line) continue;
    const heading = line.length <= 110 ? line.replace(/^\*+\s*(.*?)\s*\*+$/, '$1') : '';
    const numbered = roman.test(heading);
    if (numbered || headings.test(heading)) {
      if (!title && paragraphs.length) {
        title = paragraphs.length <= 10 && paragraphs.join('').length <= 1200 ? 'Титульная страница' : 'Начало';
      }
      if (/^(?:(часть|том|книга|part) |(эпилог|epilogue)$)/i.test(heading)) part = heading;
      else if (!numbered && !/^(глава|chapter) /i.test(heading)) part = '';
      let next = part && part !== heading ? part + ' · ' + heading : heading;
      if (title && !paragraphs.length && title !== part) {
        if (title.length + next.length < 195) next = title + ' · ' + next;
        else { paragraphs.push(title); title = ''; }
      }
      add(title, paragraphs);
      title = next;
      paragraphs = [];
    } else {
      paragraphs.push(line);
      if (paragraphs.length > 80000) fail(large);
    }
  }
  if (title && !paragraphs.length) add('', [title]);
  else add(title, paragraphs);
}

const blocks = new Set('speaker stage l sp ab head p div br section article blockquote h1 h2 h3 h4 h5 h6 ul ol li tr pre figure figcaption header footer hr v stanza poem subtitle text-author title epigraph cite empty-line'.split(' '));
const skip = new Set('script style link meta titlepage template noscript nav svg math iframe object binary image img audio video form'.split(' '));
function chapter(root, add) {
  const paragraphs = [];
  let buffer = [], title = '';
  function flush() {
    const text = clean(buffer.join(''));
    if (text) paragraphs.push(text);
    buffer = [];
  }
  function walk(node, depth) {
    if (depth > 120) fail('Слишком сложная разметка книги.');
    if (node.nodeType === 3 || node.nodeType === 4) { buffer.push(node.nodeValue); return; }
    if (node.nodeType === 11) { for (const child of node.childNodes) walk(child, depth + 1); return; }
    if (node.nodeType !== 1) return;
    const tag = node.localName.toLowerCase();
    if (skip.has(tag) || node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return;
    const block = blocks.has(tag);
    if (block) flush();
    if (!title && !paragraphs.length && /^(?:h[1-6]|title|subtitle|head)$/.test(tag)) {
      title = clean(all(node, 'p').map(p => p.textContent).join(' ') || node.textContent);
      return;
    }
    for (const child of node.childNodes) walk(child, depth + 1);
    if (block) flush();
  }
  walk(root, 0);
  flush();
  add(title, paragraphs);
}

function readFb2(bytes, { book, add }) {
  const root = xml(bytes);
  if (root.localName !== 'FictionBook') fail('Не найден документ FB2.');
  const info = first(root, 'title-info');
  book.language = label(info, 'lang');
  book.title = label(info, 'book-title') || book.title;
  book.author = all(info, 'author').slice(0, 8).map(a =>
    ['first-name', 'middle-name', 'last-name'].map(t => label(a, t)).filter(Boolean).join(' ') ||
    label(a, 'nickname')).filter(Boolean).join(', ').slice(0, 240) || book.author;
  for (const body of all(root, 'body')) {
    if (/^(notes|comments)$/i.test(body.getAttribute('name') || '')) continue;
    const sections = Array.from(body.childNodes).filter(s => s.localName === 'section');
    if (!sections.length) chapter(body, add);
    else for (const section of sections) chapter(section, add);
  }
}

function path(base, href) {
  const parts = base.split('/').slice(0, -1);
  try { href = decodeURIComponent((href || '').split(/[?#]/)[0]); }
  catch { fail(damaged); }
  if (!href || href.startsWith('/') || /[:\\\0]/.test(href)) fail(damaged);
  for (const segment of href.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') { if (!parts.pop()) fail(damaged); }
    else parts.push(segment);
  }
  return parts.join('/');
}

async function readEpub(bytes, { book, add }, zip) {
  const get = zip||archive(bytes, 48*MB);
  const container = xml(await get('META-INF/container.xml', MB));
  const opf = path('', first(container, 'rootfile')?.getAttribute('full-path'));
  const pkg = xml(await get(opf, 2 * MB));
  const meta = first(pkg, 'metadata');
  book.language = label(meta, 'language');
  book.title = label(meta, 'title') || book.title;
  book.author = label(meta, 'creator') || book.author;
  const entries = all(first(pkg, 'manifest'), 'item');
  const items = new Map(entries.map(item => [item.getAttribute('id'), item]));
  const spine = all(first(pkg, 'spine'), 'itemref');
  if (spine.length > 1000) fail(large);
  for (const ref of spine) {
    if (ref.getAttribute('linear') === 'no') continue;
    const item = items.get(ref.getAttribute('idref'));
    if (!item || !/^(application\/xhtml\+xml|text\/html)$/.test(item.getAttribute('media-type'))) continue;
    const content = await get(path(opf, item.getAttribute('href')));
    if (content.subarray(0, 100).includes(0) && ![0xfe, 0xff].includes(content[0])) fail(protectedBook);
    const body = first(xml(content), 'body');
    if (body) chapter(body, add);
  }
}

function readHtml(text,result,metadata=true) {
  // A detached template does not execute scripts or request remote resources.
  if (text.length > 16*MB) fail(large);
  const template=document.createElement('template');
  template.innerHTML=text;
  const content=template.content;
  if(metadata){
    result.book.title=clean(content.querySelector('title')?.textContent).slice(0,240)||result.book.title;
    result.book.author=clean(content.querySelector('meta[name=author]')?.content).slice(0,240)||result.book.author;
  }
  content.querySelectorAll('title,meta,link,base').forEach(node=>node.remove());
  chapter(content.querySelector('article,main')||content,result.add);
}

async function readOffice(get,word,{book,add}) {
  const file=word?'word/document.xml':'content.xml';
  const metaPath=word?'docProps/core.xml':'meta.xml';
  if(get.has(metaPath)){
    const meta=xml(await get(metaPath,MB));
    book.title=label(meta,'title')||book.title;
    book.author=label(meta,'creator')||label(meta,'initial-creator')||book.author;
    book.language=label(meta,'language');
  }
  const doc=xml(await get(file,24*MB));
  const root=first(doc,'body');
  if(!root)fail('Не найден текст документа.');
  let heading='',paragraphs=[];
  for (const p of Array.from(root.getElementsByTagName('*'))){
    if(p.localName!=='p'&&p.localName!=='h')continue;
    const text=clean(word?all(p,'t').map(t=>t.textContent).join(''):p.textContent);
    if(!text)continue;
    const style=first(p,'pStyle')?.getAttribute('w:val')||p.getAttribute('text:style-name')||'';
    if(p.localName==='h'||/^(?:heading|заголовок|title)/i.test(style)){
      if(!paragraphs.length&&heading)paragraphs.push(heading);
      add(heading,paragraphs);paragraphs=[];heading=text;
    }else paragraphs.push(text);
  }
  if(!paragraphs.length&&heading)add('',[heading]);
  else add(heading,paragraphs);
}

function readTei(bytes,{add,book}) {
  const root=xml(bytes);
  const meta=first(root,'titleStmt');
  book.title=label(meta,'title')||book.title;
  book.author=label(meta,'persName')||book.author;
  book.language=root.getAttribute('xml:lang');
  const text=first(root,'text');
  const body=first(text,'body');
  if(!body)fail('Нет текста пьесы.');
  const front=first(text,'front');
  if(front)chapter(front,add);
  const acts=Array.from(body.childNodes).filter(node=>node.localName==='div');
  if(!acts.length)chapter(body,add);
  else for(const act of acts)chapter(act,add);
  const back=first(text,'back');
  if(back)chapter(back,add);
}

export function mobiBook(file,{meta,parts}){
  const result=makeBook(file.name);
  result.book.title=clean(meta.title).slice(0,240)||result.book.title;
  result.book.author=clean([meta.author].flat().filter(Boolean).join(', ')).slice(0,240)||result.book.author;
  result.book.language=meta.language;
  for(const part of parts)readHtml(part,result,false);
  return finish(result);
}

export async function importBookFile(file,format,zip) {
  const ext = format||file?.name?.split('.').pop().toLowerCase();
  if (!file.size) fail('Файл пуст.');
  if (file.size > MAX_BOOK) fail(large);
  const bytes = zip ? null : new Uint8Array(await file.arrayBuffer().catch(() => fail('Нет доступа к файлу.')));
  const result = makeBook(file.name);
  const textBook = text => readTxt(new TextEncoder().encode(text),result);
  switch(ext){
    case 'epub': await readEpub(bytes,result,zip); break;
    case 'fb2': readFb2(bytes,result); break;
    case 'txt': case 'text': readTxt(bytes,result); break;
    case 'html': case 'htm': case 'xhtml': readHtml(decode(bytes),result); break;
    case 'docx': case 'odt': await readOffice(zip||archive(bytes),ext==='docx',result); break;
    case 'tei': readTei(bytes,result); break;
    case 'rtf': textBook(rtfText(bytes));break;
    case 'md': case 'markdown':
      textBook(decode(bytes).replace(/^#{1,6}\s+/gm,'').replace(/!?\[([^\]\n]{1,1024})\]\([^)]+\)/g,'$1'));break;
    default: fail('Неизвестный формат текста. Попробуйте EPUB, FB2 или TXT.');
  }
  return finish(result);
}
function finish(result){
  const { book } = result;
  if (!book.chapters.length) fail('В книге нет доступного текста. Выберите текстовое издание без DRM.');
  book.chapters.forEach((chapter, index) => {
    if (!chapter.title) chapter.title = book.chapters.length === 1 ? book.title : 'Глава ' + (index + 1);
  });
  return book;
}
