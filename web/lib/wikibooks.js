// Read-only, anonymous access to the Russian Wikisource. No credentials or proxy.
function createWiki(lang) {
  'use strict';

  const site = 'https://' + lang + '.wikisource.org';
  const searchCache = new Map();
  const clean = s => s.replace(/[\s\u2000-\u200b\ufeff]+/g, ' ').trim();
  const normalized = s => clean(s).toLowerCase().replaceAll('ё', 'е').replace(/[«»"„“”]/g, '');
  const sourceLink = title => site + '/wiki/' + encodeURIComponent(title.replaceAll(' ', '_')).replaceAll('%2F', '/');
  let retryAfter = 0;

  async function api(options, signal) {
    const busy = 'Викитека временно ограничила запросы. Попробуйте позже.';
    const unavailable = 'Викитека не отвечает. Проверьте подключение и повторите попытку.';
    if (signal?.aborted) throw signal.reason;
    if (Date.now() < retryAfter) throw new Error(busy);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, options.action === 'parse' ? 22000 : 9000);
    try {
      const params = new URLSearchParams({ format: 'json', formatversion: 2, origin: '*', ...options });
      // A browser can POST form-encoded wikitext without preflight. MediaWiki needs
      // the anonymous CORS marker in the URL even when sending a whole batch.
      const response = await fetch(site + '/w/api.php?' + (options.text ? 'origin=*' : params), {
        signal: controller.signal, credentials: 'omit',
        ...(options.text ? { method: 'POST', body: params } : {}),
        headers: typeof window === 'undefined' ? {'User-Agent': 'EposReader/0.1 (local literary search)'} : {} });
      if (response.status === 429) {
        const value = response.headers.get('Retry-After');
        retryAfter = Number(value) > 0 ? Date.now() + Number(value) * 1000 : Date.parse(value) || Date.now() + 15000;
        await response.body?.cancel();
        throw new Error(busy);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(unavailable);
      }
      const data = await response.json();
      if (data.error) throw new Error('Не удалось получить страницу Викитеки.');
      return data;
    } catch (error) {
      if (signal?.aborted) throw signal.reason || error;
      if (controller.signal.aborted || error instanceof TypeError || error instanceof SyntaxError) {
        throw new Error(unavailable);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  }

  async function search(query, signal) {
    const term = clean(String(query).slice(0, 100).replace(/[^\p{L}\p{N}\s-]+/gu, ' '));
    if (term.length < 2) return [];
    const key = normalized(term);
    if (searchCache.has(key)) return searchCache.get(key);

    // Prefix matches support typing. Match individual title words as well so a
    // surname can appear before or after the title in the reader's query.
    const tokens = key.split(' ').filter(word => word.length > 1);
    const broad = tokens.length > 1 && tokens.length <= 6;
    const { query: results } = await api({
      action: 'query', list: 'search|prefixsearch', psnamespace: 0, pssearch: term, pslimit: 15,
      srnamespace: 0, srsearch: broad ? tokens.map(token => 'intitle:"' + token + '"').join(' ') : 'intitle:"' + term + '"',
      srlimit: 45, srprop: ''
    }, signal);
    const found = new Map();
    for (const page of [...results.prefixsearch, ...results.search]) {
      if (!page.pageid || page.ns !== 0 || page.title.includes('/')) continue;
      const match = page.title.match(/^(.+?)\s+\(([^()]+)\)$/);
      if (!match && lang==='ru') continue; // Russian bare titles often redirect to disambiguations.
      const [, title, credit] = match || [null,page.title,'Автор не указан'];
      const year = /^\d{4}$/.test(credit) ? credit : null;
      const author = year ? 'Автор не указан' : credit.split(/[;,]/)[0].trim();
      const fullTitle = normalized(page.title);
      if (!fullTitle.includes(key) && !(broad && tokens.every(token => fullTitle.includes(token)))) continue;
      const rank = normalized(title) === key ? 0 : normalized(author) === key ? 1 : fullTitle.startsWith(key) ? 2 : 3;
      if (!found.has(fullTitle)) found.set(fullTitle, {
        id: (lang==='ru'?'wiki-':'wiki-'+lang+'-') + page.pageid, title, author, url: sourceLink(page.title), pageid: page.pageid,
        pageTitle: page.title, rank, ...(year && {year})
      });
    }
    const books = Array.from(found.values())
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 12).map(({ rank, ...book }) => book);
    if (searchCache.size >= 40) searchCache.delete(searchCache.keys().next().value);
    searchCache.set(key, books);
    return books;
  }

  async function parse(options, signal) {
    const { parse } = await api({ action: 'parse', disableeditsection: 1, disabletoc: 1,
      prop: 'text|categories|parsewarnings', ...options }, signal);
    if (typeof parse?.text !== 'string' || parse.text.length > 12000000) {
      throw new Error('Страница Викитеки недоступна или слишком велика.');
    }
    return parse;
  }

  function fragment(html) {
    // A detached template keeps media and scripts inert. Only plain text leaves this module.
    const template = document.createElement('template');
    template.innerHTML = html;
    const root = template.content;
    root.querySelectorAll(
      '#headertemplate, .headertemplate, .ws-noexport, .noprint, .navbox, .metadata, .licensetemplate, .reference, ' +
      '.references, .mw-editsection, .mw-cite-backlink, .pagenum, .interwiki-info, .toc, [hidden], ' +
      'style, script, form, figure, img, iframe, link, noscript, table.navbox, sup.reference'
    ).forEach(node => node.remove());
    root.querySelectorAll('br').forEach(node => node.replaceWith('\n'));
    return root;
  }

  function extract(root, initialTitle) {
    const sections = [];
    let current = { title: initialTitle, paragraphs: [] };
    for (const el of root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,pre,.rem,.poem,blockquote')) {
      if (el.parentElement?.closest('.poem, p, .rem') || (el.matches('blockquote') && el.querySelector('p,.poem,pre'))) continue;
      const text = clean(el.textContent);
      if (!text) continue;
      if (el.querySelector('a[href]') && /^(?:Главы|Части|Книги|Тома)\s*:/i.test(text)) continue;
      if (/^H\d$/i.test(el.tagName)) {
        if (/^(?:примечания|комментарии|ссылки|литература|см\. также|источники|другие редакции|варианты)\s*$/i.test(text)) break;
        if (current.paragraphs.length) sections.push(current);
        current = { title: text, paragraphs: [] };
      } else if (el.matches('.poem,pre')) {
        const raw = el.textContent.replace(/^-{8,}\s*$/gm, '\n');
        for (const group of raw.split(/\n[ \t]*\n+/)) {
          const block = group.split('\n').map(clean).filter(Boolean).join('\n');
          if (!block) continue;
          if (/^(?:глава|часть|том)\s+[а-яёivxlcdm0-9]+[.:]?$/i.test(block)) {
            if (current.paragraphs.length) sections.push(current);
            current = { title: block, paragraphs: [] };
          } else current.paragraphs.push(block);
        }
      } else if (!/^(?:Оглавление|Содержание|[←→]|\[\[|Источник:)/i.test(text)) {
        current.paragraphs.push(text);
      }
    }
    if (current.paragraphs.length) sections.push(current);
    return sections;
  }

  function subpages(root, title) {
    const paths = new Set();
    for (const link of root.querySelectorAll('a[href^="/wiki/"]')) {
      let path;
      try { path = decodeURIComponent(link.getAttribute('href').slice(6).split(/[?#]/)[0]).replaceAll('_', ' '); }
      catch { continue; }
      // Only allow literal subpages of the requested work for the combined parse below.
      if (path.startsWith(title + '/') && !/[\[\]{}|<>#\r\n]/.test(path) && path.length < 220) paths.add(path);
    }
    const names = Array.from(paths);
    const tail = name => name.slice(title.length + 1);
    const full = names.find(name => /^(?:Весь текст|Текст целиком|Полный текст)$/i.test(tail(name)));
    const editions = names.filter(name => /^(?:ПСС|СО|ДО|ВТ|СС|Версия|Издание|Редакция|[12]\d{3})(?:\s|$)/i.test(tail(name)));
    const order = name => /\(ДО\)|\/ДО$/i.test(name) ? 3 : /\((СО|ВТ)/i.test(name) ? 0 : 1;
    editions.sort((a, b) => order(a) - order(b));
    const contents = names.filter(name => !editions.includes(name) &&
      !/^(?:Примечани|Комментари|Иллюстрац|Содержани|Оглавление|Дореформенн)/i.test(tail(name)) &&
      !names.some(other => other.startsWith(name + '/')));
    return { contents, editions, full };
  }

  function pause(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const cancel = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, ms);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  // Keep the same limits as local EPUB import. Stop between chapters, never in the middle of a paragraph.
  const limit = { pages: 1000, requests: 45, sections: 1000, chars: 4000000, paragraphs: 80000 };
  const tooLarge = 'Книга слишком велика для читалки. Откройте её на сайте Викитеки.';
  const noText = 'Не удалось разобрать текст. Откройте издание на сайте Викитеки.';

  async function read(book, signal, onProgress = () => {}) {
    const pageid = Number(book.pageid);
    if (!Number.isSafeInteger(pageid) || pageid <= 0) throw new Error('Не указана книга Викитеки.');
    const chapters = [];
    let requests = 0, pages = 0, chars = 0, paragraphs = 0;
    let incomplete = /(?:^|[\s(«])(?:отрывок|фрагмент)(?:[\s)».,:]|$)/i.test(book.title);
    let retried = false;

    async function get(options) {
      if (++requests > limit.requests) throw new Error(tooLarge);
      // Sequential requests only. Give the public service a break between batches.
      if (requests > 1) await pause(850, signal);
      let page;
      try {
        page = await parse(options, signal);
      } catch (error) {
        const delay = retryAfter - Date.now();
        if (retried || signal?.aborted || delay <= 0 || delay > 60000) throw error;
        retried = true;
        onProgress('Викитека занята. Повтор через ' + Math.ceil(delay / 1000) + ' с');
        await pause(delay + 200, signal);
        page = await parse(options, signal);
      }
      if (page.categories?.some(c => /^(?:Неполные_тексты|Неполные_произведения|Фрагменты_произведений)/i.test(c.category))) {
        incomplete = true;
      }
      return page;
    }

    function append(parts) {
      for (const part of parts) {
        paragraphs += part.paragraphs.length;
        for (const p of part.paragraphs) chars += p.length;
        if (chars > limit.chars || paragraphs > limit.paragraphs || chapters.length >= limit.sections) {
          throw new Error(tooLarge);
        }
        chapters.push(part);
      }
    }

    async function consumePage(options, heading, depth) {
      if (depth > 5) throw new Error(noText);
      const page = await get({ ...options, redirects: 1 });
      const root = fragment(page.text);
      const { contents, editions, full } = subpages(root, page.title);
      const sections = extract(root, heading);
      const size = sections.reduce((sum, section) => sum + section.paragraphs.join(' ').length, 0);
      const hasIndex = contents.length && (size < 1800 || contents.length >= 4 && size < 12000);
      if (size > 20 && !hasIndex && (size > 1800 || (!full && !editions.length))) {
        if (page.parsewarnings?.some(w => /(?:limit|превышен)/i.test(String(w)))) incomplete = true;
        append(sections);
      } else if (full || (!contents.length && editions.length)) {
        await consumePage({ page: full || editions[0] }, heading, depth + 1);
      } else if (contents.length) {
        // Red links in a table of contents point to chapters not published yet.
        for (const link of root.querySelectorAll('a.new[href]')) {
          const target = new URL(link.getAttribute('href'), site).searchParams.get('title')?.replaceAll('_', ' ');
          if (target?.startsWith(page.title + '/') && /\/(?:Глава|Часть|Том|Эпилог|Пролог|Действие)/i.test(target)) incomplete = true;
        }
        await consumeIndex(contents, page.title, depth);
      } else {
        throw new Error(noText);
      }
    }

    async function consumeIndex(paths, parent, depth) {
      const total = paths.length;
      let done = 0;
      // A volume may already be close to the 2 MiB MediaWiki expansion limit.
      // Open it directly. For small chapters, adapt the next packet to observed size.
      const volume = path => /\/(?:Том|Книга)\s+[^/]+$/i.test(path);
      const heading = path => path.slice(parent.length + 1).replaceAll('/', ' · ');
      let batch = total > 100 ? 40 : 16;
      while (done < total) {
        if (signal?.aborted) throw signal.reason;
        if (pages >= limit.pages) throw new Error(tooLarge);
        onProgress('Загружено разделов ' + done + ' из ' + total);
        const path = paths[done];
        let count = Math.min(batch, total - done, limit.pages - pages);
        for (let i = 0; i < count; i++) {
          if (volume(paths[done + i])) count = Math.max(i, 1);
        }
        if (count === 1) {
          pages++;
          await consumePage({ page: path }, heading(path), depth + 1);
          done++;
          batch = Math.min(16, total - done);
          continue;
        }
        const packet = paths.slice(done, done + count);
        const text = packet.map((name, i) =>
          '<div id="ws-reader-' + i + '"></div>\n{{:' + name + '}}\n').join('');
        const combined = await get({ text, contentmodel: 'wikitext' });
        // Separate the raw HTML before building the DOM: some upstream chapters
        // contain unbalanced tags. An over-limit transclusion is a link to itself.
        const pieces = combined.text.split(/<div id="ws-reader-\d+"><\/div>/).slice(1);
        let loaded = 0;
        if (pieces.length === count) for (let i = 0; i < count; i++) {
          const node = fragment(pieces[i]);
          const parts = extract(node, heading(packet[i]));
          const first = parts[0]?.paragraphs[0];
          if (!first || first === packet[i] || subpages(node, packet[i]).contents.length) break;
          append(parts);
          loaded++;
          if (i % 12 === 11) await pause(0, signal);
        }
        done += loaded;
        pages += loaded;
        if (loaded < count) {
          // Retry only the first unresolved page directly, then resume batching.
          batch = 1;
        } else {
          const estimate = Math.floor(count * 430000 / Math.max(1, combined.text.length));
          batch = Math.max(2, Math.min(60, count * 2, estimate));
        }
      }
      onProgress('Загружено разделов ' + total + ' из ' + total);
    }

    try {
      onProgress('Открываю издание в Викитеке…');
      await consumePage({ pageid }, book.title, 0);
    } catch (error) {
      if (signal?.aborted || !chapters.length) throw error;
      // A later chunk may fail offline or because of a rate limit. Do not present
      // the downloaded prefix as the complete publication.
      incomplete = true;
    }
    if (!chapters.length) throw new Error(noText);
    if (incomplete) chapters[0].title = 'Отрывок · ' + chapters[0].title;
    return chapters;
  }

  return { search, read };
}
const wikis = new Map()
export function wikiFor(language) {
  const lang=['ru','en','uk','de','fr'].includes(language)?language:'ru'
  if(!wikis.has(lang)) wikis.set(lang,createWiki(lang))
  return wikis.get(lang)
}
export const WikiBooks=wikiFor('ru')
