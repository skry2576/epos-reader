import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { fileForEdition } from './archive-open.mjs';

const LIMIT = 12;
const contact = process.env.BOOK_SEARCH_CONTACT?.trim();
const agent = 'EposReader/0.1' + (contact ? ' (' + contact + ')' : '');
const googleKey = process.env.GOOGLE_BOOKS_API_KEY?.trim();

// Enforce the per-process limits at request time. An aborted search waiting
// for a slot doesn't consume one or delay a newer query.
function rateLimit(max, windowMs) {
  const starts = [];
  return async signal => {
    while (true) {
      signal?.throwIfAborted();
      const now = performance.now();
      while (starts.length && now - starts[0] >= windowMs) starts.shift();
      if (starts.length < max) {
        starts.push(now);
        return;
      }
      const delay = Math.ceil(starts[0] + windowMs - now);
      if (delay > 2500) throw new Error('Catalogue rate limit');
      await wait(delay, undefined, { signal });
    }
  };
}

const openLibrarySlot = rateLimit(1, 1000);
const appleSlot = rateLimit(20, 60_000);

async function request(endpoint, params, signal) {
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries(params)) {
    for (const item of [value].flat()) url.searchParams.append(key, item);
  }
  const res = await fetch(url, {
    signal, redirect: 'error',
    headers: { 'User-Agent': agent, Accept: 'application/json' }
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(url.hostname + ' HTTP ' + res.status);
  }
  return res.json();
}

function clean(value, limit = 500) {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, '').replaceAll('&amp;', '&')
    .replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, limit).toWellFormed();
}

function list(value) {
  return Array.isArray(value) ? value : [value];
}

function languageCode(language) {
  const code = clean(list(language)[0]).toLowerCase();
  if (/^[a-z]{2,3}$/.test(code)) {
    const short = new Intl.Locale(code).language;
    if (short.length === 2) return short;
  }
}

// The client receives only bibliographic data and canonical HTTPS pages.
// A preview, a lending link and a purchasable ebook are not reader downloads.
function results(source, rows, convert) {
  if (!Array.isArray(rows)) throw new Error(source + ': invalid response');
  const matches = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const value = convert(row);
    if (!value || matches.has(value.id)) continue;
    const title = clean(value.title);
    if (!title || value.url.length > 4096) continue;
    const author = clean(list(value.author).filter(a => typeof a === 'string' && a.trim()).slice(0, 4).join(', '), 320);
    const year = /^\d{4}\b/.exec(String(value.year ?? ''))?.[0];
    const language = languageCode(value.language);
    const book = { id: value.id, source, title, author: author || 'Автор не указан', url: value.url };
    if (year) book.year = year;
    if (language) book.language = language;
    // Use counts of user ratings, never a rating average or the order in the search results.
    if (Number.isSafeInteger(value.popularity) && value.popularity >= 0) book.popularity = value.popularity;
    matches.set(book.id, book);
    if (matches.size >= LIMIT) break;
  }
  return [...matches.values()];
}

function isbnOf(query) {
  const digits = query.toUpperCase().replace(/^ISBN(?:-1[03])?:?/, '').replace(/[\s-]+/g, '');
  return /^(?:\d{9}[\dX]|97[89]\d{10})$/.test(digits) ? digits : '';
}

// Keep user input literal when a catalogue interprets its 'q' as Solr syntax.
const words = query => clean(query).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
const shortId = text => createHash('sha256').update(text).digest('base64url').slice(0, 24);

function phoneticRussian(word) {
  const sounds={shch:'щ',zh:'ж',kh:'х',ts:'ц',ch:'ч',sh:'ш',yu:'ю',ya:'я',yo:'ё'}
  const letters='абцдефгхийклмнопкрстуввхыз'
  return word.replace(/shch|zh|kh|ts|ch|sh|yu|ya|yo|[a-z]/g, token =>
    sounds[token] || letters[token.charCodeAt(0)-97])
}
function catalogueQuery(query, authorField, lang) {
  const isbn = isbnOf(query);
  if (isbn) return 'isbn:' + isbn;
  return words(query).slice(0, 16).map(word => {
    const forms = lang==='ru' && /^[a-z]{2,}$/.test(word) ? [word,phoneticRussian(word)] : [word];
    return '(' + forms.map(w => 'title:"' + w + '" OR ' + authorField + ':"' + w + '"').join(' OR ') + ')';
  }).join(' AND ');
}

async function lookupEditions(q, lang, signal) {
  await openLibrarySlot(signal);
  const data = await request('https://openlibrary.org/search.json', {
    q, lang, limit: LIMIT,
    fields: 'key,title,author_name,ratings_count,first_publish_year,editions,editions.title,editions.key,editions.language,editions.publish_date,editions.ebook_access,editions.ia,editions.has_fulltext'
  }, signal);
  const editions = new Map();
  const books = results('openlibrary', data?.docs, work => {
    const id = /^(?:\/works\/)?(OL\d{1,20}W)$/.exec(work.key)?.[1];
    if (!id) return;
    const edition = work.editions?.docs?.[0];
    const editionId = /^\/books\/(OL\d{1,20}M)$/.exec(edition?.key)?.[1];
    if (editionId && !editions.has('ol-' + editionId)) editions.set('ol-' + editionId, edition);
    const path = editionId ? '/books/' + editionId : '/works/' + id;
    const editionYear = /\b\d{4}\b/.exec(String(edition?.publish_date ?? ''))?.[0];
    return {
      id: 'ol-' + (editionId || id), title: edition?.title || work.title, author: work.author_name,
      url: 'https://openlibrary.org' + path, year: editionYear || work.first_publish_year, language: edition?.language,
      popularity: work.ratings_count
    };
  });
  const candidates = [];
  for (const book of books) {
    const edition = editions.get(book.id);
    if (edition?.ebook_access === 'borrowable') book.access = 'borrow';
    if (edition?.ebook_access === 'public' && book.language && candidates.length < 4) candidates.push(book);
  }
  await Promise.allSettled(candidates.map(async book => {
    const file = await fileForEdition(editions.get(book.id), book.language, signal);
    if (file) Object.assign(book, file);
  }));
  signal?.throwIfAborted();
  return books;
}

async function openLibrary(query, signal, requestedLanguage) {
  const criteria = catalogueQuery(query, 'author', requestedLanguage);
  if (!criteria) return [];
  const languages = {ru:'rus', en:'eng', uk:'ukr', fr:'fre', de:'ger'};
  const lang = requestedLanguage && requestedLanguage !== 'all' ? requestedLanguage :
    /[a-z]/i.test(query) && !/\p{Script=Cyrillic}/u.test(query) ? 'en' : 'ru';
  const code = languages[requestedLanguage];
  const q = code ? criteria + ' AND language:' + code : criteria;
  // The API supplies just one edition per work. Search within public editions
  // first, so a newer, closed edition cannot hide a downloadable translation.
  if (requestedLanguage) {
    const open = await lookupEditions(q + ' AND ebook_access:public', lang, signal);
    if (open.some(book => book.readUrl)) return open;
  }
  return lookupEditions(q, lang, signal);
}

async function archive(query, signal) {
  const criteria = catalogueQuery(query, 'creator');
  if (!criteria) return [];
  const data = await request('https://archive.org/advancedsearch.php', {
    q: 'mediatype:texts AND ' + criteria, rows: LIMIT, output: 'json',
    'fl[]': ['title', 'creator', 'identifier', 'year', 'language']
  }, signal);
  return results('archive', data?.response?.docs, item => {
    const code = item.identifier;
    if (typeof code !== 'string' || !/^[a-z\d_-][a-z\d_.-]{0,255}$/i.test(code)) return;
    return {
      id: 'ia-' + shortId(code), title: list(item.title)[0], author: item.creator,
      url: 'https://archive.org/details/' + code, year: item.year, language: item.language
    };
  });
}

async function appleBooks(query, signal) {
  await appleSlot(signal);
  // The US storefront indexes books in many languages, including Russian.
  const data = await request('https://itunes.apple.com/search', {
    term: query, country: 'us', media: 'ebook', entity: 'ebook', limit: LIMIT
  }, signal);
  const books = results('applebooks', data?.results, book => {
    if (book.kind !== 'ebook' || !/^[1-9]\d{0,19}$/.test(book.trackId)) return;
    return {
      id: 'ab-' + book.trackId, title: book.trackName, author: book.artistName,
      url: 'https://books.apple.com/us/book/id' + book.trackId, year: book.releaseDate, popularity: book.userRatingCount
    };
  });
  // This endpoint also suggests other books. Keep actual matches where
  // available, but retain its spelling corrections if no result is literal.
  const tokens = words(query).filter(w => w.length > 1);
  const matches = books.filter(book => {
    const text = words(book.title + ' ' + book.author).join(' ').replaceAll('ё', 'е');
    return tokens.every(w => text.includes(w.replaceAll('ё', 'е')));
  });
  return matches.length ? matches : books;
}

async function crossref(query, signal) {
  const isbn = isbnOf(query);
  const params = isbn ? { filter: 'type:book,isbn:' + isbn } : { filter: 'type:book', 'query.bibliographic': query };
  const data = await request('https://api.crossref.org/works', {
    ...params, rows: LIMIT, select: 'title,original-title,author,editor,DOI,published,type'
  }, signal);
  const terms = words(query).filter(w => w.length > 1);
  return results('crossref', data?.message?.items, item => {
    const doi = item.DOI;
    if (item.type !== 'book' || typeof doi !== 'string' || !/^10\.\d{4,9}\/\S{1,512}$/.test(doi)) return;
    const path = doi.split('/');
    if (path.some(part => part === '.' || part === '..')) return;
    const names = list(item.author?.length ? item.author : item.editor)
      .map(a => a?.name || [a?.given, a?.family].filter(Boolean).join(' '));
    const titles = [item.title, item['original-title']].flat().filter(t => typeof t === 'string' && t.trim());
    const title = /\p{Script=Cyrillic}/u.test(query) ? titles.find(t => /\p{Script=Cyrillic}/u.test(t)) || titles[0] : titles[0];
    // Crossref also matches publishers and references. Avoid unrelated books.
    const text = words([...titles, ...names].join(' ')).join(' ').replaceAll('ё', 'е');
    if (!isbn && terms.length && !terms.every(t => text.includes(t.replaceAll('ё', 'е')))) return;
    return {
      id: 'cr-' + shortId(doi.toLowerCase()), title, author: names,
      url: 'https://doi.org/' + path.map(encodeURIComponent).join('/'),
      year: item.published?.['date-parts']?.[0]?.[0]
    };
  });
}

async function googleBooks(query, signal) {
  const isbn = isbnOf(query);
  const data = await request('https://www.googleapis.com/books/v1/volumes', {
    q: isbn ? 'isbn:' + isbn : query, printType: 'books', maxResults: LIMIT,
    fields: 'totalItems,items(id,volumeInfo(title,authors,publishedDate,language))', key: googleKey
  }, signal);
  if (data?.totalItems === 0) return [];
  return results('googlebooks', data?.items, item => {
    if (typeof item.id !== 'string' || !/^[\w-]{1,90}$/.test(item.id)) return;
    const info = item.volumeInfo;
    return {
      id: 'gb-' + item.id, title: info?.title, author: info?.authors,
      url: 'https://books.google.com/books?id=' + item.id, year: info?.publishedDate, language: info?.language
    };
  });
}

async function gutendex(query, signal) {
  const data = await request('https://gutendex.com/books/', { search: query }, signal);
  return results('gutendex', data?.results, book => {
    if (book.media_type !== 'Text' || !Number.isSafeInteger(book.id) || book.id <= 0) return;
    // Project Gutenberg requests links to landing pages, not hotlinks to files.
    return {
      id: 'pg-' + book.id, title: book.title,
      author: list(book.authors).map(a => clean(a?.name).split(', ').reverse().join(' ')),
      url: 'https://www.gutenberg.org/ebooks/' + book.id, language: book.languages
    };
  });
}

export const providers = [
  { id: 'openlibrary', label: 'Open Library', search: openLibrary },
  { id: 'applebooks', label: 'Apple Books', search: appleBooks },
  { id: 'archive', label: 'Internet Archive', search: archive },
  { id: 'crossref', label: 'Crossref', search: crossref },
];

if (googleKey) providers.push({ id: 'googlebooks', label: 'Google Books', search: googleBooks });
if (process.env.ENABLE_GUTENDEX === '1') providers.push({ id: 'gutendex', label: 'Project Gutenberg', search: gutendex });
