// Public bibliographic records only. These sources do not provide files to this adapter.
const LIMIT = 12;
const contact = process.env.BOOK_SEARCH_CONTACT?.trim();
const headers = { Accept: 'application/json', 'User-Agent': 'EposReader/0.1 (' + (contact || 'local reading app prototype') + ')' };

async function getJSON(endpoint, params, signal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, { headers, signal, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(url.hostname + ' HTTP ' + response.status);
  }
  const data = await response.json();
  if (!data || data.error) throw new Error(url.hostname + ': ошибка поиска');
  return data;
}

function label(value, limit) {
  if (typeof value !== 'string') return '';
  const str = value.replace(/[\s\u0000-\u001f]+/g, ' ').trim();
  return str.length <= limit && str.isWellFormed() ? str : '';
}

// https://github.com/FantLab/FantLab-API/blob/master/Docs/search.md
async function fantlab(query, signal, language, related, meta) {
  const q = query.trim();
  if (!q) return [];
  const rows = await getJSON('https://api.fantlab.ru/search-works', { q, page: 1, onlymatches: 1 }, signal);
  if (!Array.isArray(rows)) throw new Error('ФантЛаб: некорректный ответ');
  // Keep cycles separate from book results. A cycle itself has no file.
  if (meta) meta.candidates = rows.slice(0, 45).flatMap(row => {
    const id = String(row?.work_id);
    const titles = [row?.rusname, row?.name, row?.altname].map(n => label(n, 300)).filter(Boolean);
    const kind = row?.name_eng;
    if (!/^[1-9]\d{0,14}$/.test(id) || !titles.length ||
        !['cycle','epic','novel','collection','story','novella','shortstory','piece'].includes(kind)) return [];
    return [{id, kind, titles, author: label(row.all_autor_rusname, 320) || label(row.autor_rusname, 320),
      originalAuthor: label(row.all_autor_name, 320), votes: Number(row.markcount) || 0}];
  });
  const books = new Map();
  for (const row of rows) {
    const id = String(row?.work_id);
    if (!/^[1-9]\d{0,15}$/.test(id) || books.has(id) ||
        ['cycle', 'epic', 'conditionalcycle', 'excerpt', 'review', 'article', 'annotation', 'interview'].includes(row.name_eng)) continue;
    const title = label(row.rusname, 500) || label(row.name, 500);
    const author = label(row.all_autor_rusname, 320) || label(row.autor_rusname, 320) || label(row.all_autor_name, 320);
    if (!title || !author) continue;
    const book = { id: 'fl-' + id, source: 'fantlab', title, author, url: 'https://fantlab.ru/work' + id };
    if (/^[1-9]\d{3}$/.test(row.year)) book.year = String(row.year);
    // Search-works returns a vote count and a localized name, but no book language.
    if (Number.isSafeInteger(row.markcount) && row.markcount >= 0) book.popularity = row.markcount;
    books.set(id, book);
    if (books.size === LIMIT) break;
  }
  return [...books.values()];
}

// https://www.wikidata.org/wiki/Wikidata:Data_access
// A work and its film adaptations often share a title and author. Check P31 before
// exposing an item as a book. A Russian catalogue label does not imply a Russian edition.
const workTypes = new Set([
  'Q7725634', 'Q47461344', 'Q571', 'Q8261', // literary work, written work, book, novel
  'Q49084', 'Q25379', 'Q37484', 'Q5185279', // story, play, epic, poem
]);
// Wikidata P407 describes the original work. Resolve frequent language items to
// their P218 (ISO 639-1) codes locally, without a fourth request for every query.
const languageCodes = {
  Q7737: 'ru', Q1860: 'en', Q150: 'fr', Q188: 'de', Q1321: 'es', Q652: 'it',
  Q5287: 'ja', Q809: 'pl', Q7850: 'zh', Q7411: 'nl', Q9056: 'cs', Q8798: 'uk',
  Q9035: 'da', Q9176: 'ko', Q9129: 'el', Q7918: 'bg', Q5885: 'ta', Q9199: 'vi',
  Q9288: 'he', Q9072: 'et', Q9299: 'sr',
};
const isItem = id => typeof id === 'string' && /^Q[1-9]\d{0,15}$/.test(id);
const claims = (item, prop) => (item.claims?.[prop] || [])
  .filter(claim => claim.rank !== 'deprecated')
  .map(claim => claim.mainsnak?.datavalue?.value).filter(Boolean);

async function wikidata(query, signal, language, related, meta) {
  const q = query.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!q) return [];
  const request = params => getJSON('https://www.wikidata.org/w/api.php',
    { format: 'json', formatversion: 2, uselang: 'ru', ...params }, signal);
  const entities = async (ids, props) => {
    const data = await request({ action: 'wbgetentities', ids: ids.join('|'), props, languages: 'ru|en' });
    if (!data.entities) throw new Error('Викиданные: некорректный ответ');
    return data.entities;
  };

  const results = await request({
    action: 'query', list: 'search', srsearch: '"' + q + '" haswbstatement:P50',
    srnamespace: 0, srprop: '', srlimit: LIMIT
  });
  if (!Array.isArray(results.query?.search)) throw new Error('Викиданные: некорректный ответ');
  const ids = [...new Set(results.query.search.map(row => row.title).filter(isItem))].slice(0, LIMIT);
  if (!ids.length) return [];
  const works = await entities(ids, 'labels|claims');
  const books = [];
  const writers = new Set();
  for (const id of ids) {
    const item = works[id];
    const title = label(item?.labels?.ru?.value, 500);
    if (!title || !claims(item, 'P31').some(type => workTypes.has(type.id))) continue;
    const authors = [...new Set(claims(item, 'P50').map(a => a.id).filter(isItem))].slice(0, 4);
    if (!authors.length) continue;
    for (const author of authors) writers.add(author);
    const book = { id: 'wd-' + id, source: 'wikidata', title, url: 'https://www.wikidata.org/wiki/' + id };
    const languages = claims(item, 'P407');
    const language = languages[0]?.id;
    if (languages.length === 1 && Object.hasOwn(languageCodes, language)) book.language = languageCodes[language];
    const years = claims(item, 'P577').filter(value => value.precision >= 9 && /^\+[1-9]\d{3}-/.test(value.time))
      .map(value => value.time.slice(1, 5));
    if (years.length) book.year = years.sort()[0];
    const series = claims(item, 'P179').map(value => value.id).filter(isItem);
    books.push({ book, authors, series, original: label(item.labels?.en?.value, 300) });
  }
  if (!writers.size) return [];
  // 12 works × 4 authors stays under the public wbgetentities limit of 50 IDs.
  const names = await entities([...writers], 'labels');
  if (meta) meta.candidates = [];
  return books.flatMap(({ book, authors, series, original }) => {
    const author = authors.map(id => names[id]?.labels).map(person => person?.ru?.value || person?.en?.value)
      .filter(Boolean).join(', ');
    const credit = label(author, 320);
    if (credit && meta && series.length) meta.candidates.push({
      work: book.id.slice(3), series: series.slice(0, 2), author: credit, authors, titles: [book.title, original].filter(Boolean)
    });
    return credit ? [{ ...book, author: credit }] : [];
  });
}

export const providers = [
  { id: 'fantlab', label: 'ФантЛаб', search: fantlab },
  { id: 'wikidata', label: 'Викиданные', search: wikidata },
];
