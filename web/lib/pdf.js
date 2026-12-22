// The original file never leaves the device. Scans are stored as a single local blob.
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_TEXT = 4_000_000;
const MAX_CHAPTER = 80_000;
const large = 'Слишком большая книга. Лимиты PDF — 25 МБ, 1500 страниц и 4 млн знаков.';
const damaged = 'Не удалось прочитать PDF. Проверьте, что файл не повреждён.';
const protectedPdf = 'Этот PDF защищён. Выберите файл без пароля с разрешённым копированием текста.';
class PdfError extends Error {}
const clean = s => s.replace(/[\x00-\x08\x0b\x0e-\x1f\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const label = s => typeof s === 'string' ? clean(s).slice(0, 240).replace(/[\ud800-\udbff]$/, '') : '';
const heading = /^(?:(?:глава|часть|книга|том|chapter|part)\s+(?:\d+|[ivxlcdm]+|[а-яё]+(?:ая|ой|ий|ый)|one|two|three|four|five|six|seven|eight|nine|ten)|пролог|эпилог|предисловие|введение|заключение|prologue|epilogue)(?:$|[.:]|\s+[–—-])/i;
const pageNumber = /^(?:[–—-]\s*|стр\.?\s*|page\s*)?\d{1,4}(?:\s*[–—-]|\s*(?:из|of|\/)\s*\d{1,4})?$/i;

// PDF.js yields text fragments, sometimes a single letter, sometimes a full line.
// Read the stream a page at a time and use baselines and gaps to recover words.
async function readLines(page, budget) {
  const view = page.getViewport({ scale: 1 });
  const lines = [];
  let line;
  function finish() {
    if (!line) return;
    line.text = clean(line.text);
    const margin = line.y < view.height * .1 || line.y > view.height * .9;
    if (line.text && !(margin && pageNumber.test(line.text))) lines.push(line);
    if (lines.length > 10_000) throw new PdfError(large);
    line = null;
  }
  const reader = page.streamTextContent().getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const item of value.items) {
        if (item.str) {
          if ((budget.left -= item.str.length) < 0) throw new PdfError(large);
          const [x, y] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
          const size = item.height || 12;
          if (line && Math.abs(line.y - y) > .55 * Math.max(line.size, size)) finish();
          if (!line) line = { x, y, size, end: x, text: '' };
          if (x - line.end > size * .18) line.text += ' ';
          line.text += item.str;
          line.end = x + item.width;
        }
        if (item.hasEOL) finish();
      }
    }
  } catch (error) {
    // PDF.js needs an explicit Error as its cancellation reason, even on overflow.
    reader.cancel(error).catch(() => {});
    throw error;
  }
  finish();
  return lines;
}

function composeBook(title, author) {
  const chapters = [];
  let chapter = '', part = 1, size = 0, total = 0, count = 0;
  let paragraphs = [], fragments = [], prev;
  function finish() {
    if (!paragraphs.length) return;
    if (chapters.length >= 1000) throw new PdfError(large);
    const name = chapter || 'Начало';
    chapters.push({ title: part === 1 ? name : name + ' · ' + part, paragraphs });
    paragraphs = [];
    size = 0;
    part++;
  }
  function flush() {
    let text = fragments.join('').replace(/\u00ad/g, '').trim();
    fragments = [];
    if ((total += text.length) > MAX_TEXT) throw new PdfError(large);
    while (text) {
      if (size + text.length + 1 > MAX_CHAPTER || paragraphs.length >= 2000) finish();
      let cut = Math.min(text.length, MAX_CHAPTER);
      if (cut < text.length) {
        const space = text.lastIndexOf(' ', cut - 1);
        if (space > cut * .75) cut = space + 1;
        if (/[\ud800-\udbff]/.test(text[cut - 1])) cut--;
      }
      if (++count > 80_000) throw new PdfError(large);
      size += cut + Number(paragraphs.length > 0);
      paragraphs.push(text.slice(0, cut));
      text = text.slice(cut);
    }
  }
  function addPage(lines) {
    const right = lines.reduce((max, line) => Math.max(max, line.end), 0);
    for (const line of lines) {
      const { text, x, y, size: font } = line;
      if (text.length <= 110 && (heading.test(text) || /^[IVXLCDM]{1,9}\.?$/.test(text))) {
        flush();
        if (chapter && !paragraphs.length) {
          if (chapter.length + text.length < 197) {
            chapter += ' · ' + text;
            continue;
          }
          fragments.push(chapter);
          flush();
        }
        finish();
        chapter = text;
        part = 1;
        prev = null;
        continue;
      }
      if (fragments.length) {
        const newPage = line === lines[0];
        const gap = y - prev.y;
        const hyphen = /\p{L}[-\u00ad\u2010]$/u.test(prev.text) && /^\p{Ll}/u.test(text);
        const separate = newPage ? !/^\p{Ll}/u.test(text) :
          gap < 0 || gap > 1.65 * Math.max(prev.size, font) || x - prev.x > .85 * font ||
          (right - prev.end > 3 * font && /[.?!…»”]$/.test(prev.text));
        if (hyphen) fragments[fragments.length - 1] = prev.text.slice(0, -1);
        else if (separate || /^[-—–•]\s/.test(text)) flush();
        else fragments.push(' ');
      }
      fragments.push(text);
      prev = line;
    }
  }
  function result() {
    flush();
    if (chapter && !paragraphs.length) { fragments.push(chapter); chapter = ''; flush(); }
    finish();
    if (!chapters.length) throw new PdfError('В PDF нет доступного текста. Для сканов нужно распознавание текста.');
    if (!chapter && chapters.length === 1) chapters[0].title = title;
    return { title, author, chapters };
  }
  return { addPage, result };
}

export async function importPdf(file, report = () => {}, {scans=false,signal}={}) {
  if (!file?.size) throw new PdfError('Файл пуст.');
  if (file.size > (scans ? 64*1024*1024 : MAX_BYTES)) throw new PdfError(scans?'Файл PDF больше 64 МБ.':large);
  const data = new Uint8Array(await file.arrayBuffer().catch(() => { throw new PdfError('Нет доступа к файлу.'); }));
  if (!new TextDecoder().decode(data.subarray(0, 1024)).includes('%PDF-')) throw new PdfError(damaged);
  const pdf = await import('/vendor/pdf.min.mjs').catch(() => {
    throw new PdfError('Не удалось загрузить модуль PDF. Проверьте соединение и обновите браузер.');
  });
  pdf.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
  let task;
  try {
    task = pdf.getDocument({ data, disableFontFace: true, useSystemFonts: true, useWorkerFetch: false,
      useWasm: false, verbosity: pdf.VerbosityLevel.ERRORS });
    const doc = await task.promise;
    if (doc.numPages > 1500) throw new PdfError(large);
    const permissions = await doc.getPermissions();
    if (permissions && !permissions.has(pdf.PermissionFlag.COPY)) throw new PdfError(protectedPdf);
    const { info } = await doc.getMetadata().catch(() => ({ info: {} }));
    const title = label(info.Title).replace(/^(?:untitled|без названия)$/i, '') ||
      label(file.name?.replace(/\.pdf$/i, '')) || 'Без названия';
    const author=label(info.Author)||'Автор не указан';
    const original=()=>({title,author,chapters:[{title,kind:'pdf',pages:doc.numPages,file}]});
    const book = composeBook(title, author);
    let printed=0;
    const budget = { left: MAX_TEXT };
    for (let n = 1; n <= doc.numPages; n++) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n);
      try {
        const lines=await readLines(page,budget);
        if(lines.some(({text})=>text.length>=3&&!pageNumber.test(text)))printed++;
        book.addPage(lines);
      }
      finally { page.cleanup(); }
      if (n === 1 || n % 5 === 0 || n === doc.numPages) report('Обработка PDF · ' + n + ' / ' + doc.numPages);
    }
    if(scans && (!printed || printed<doc.numPages*.65))return original();
    return book.result();
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof PdfError) throw error;
    throw new PdfError(error.name === 'PasswordException' ? protectedPdf : damaged);
  } finally {
    await task?.destroy().catch(() => {});
  }
}
