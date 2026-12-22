import { createHash } from 'node:crypto';

// Fixed revisions keep the same edition and paragraph offsets in a saved
// library. Only paths and credits are indexed. Readers fetch the TXT directly.
const ruslit = 'd0rj/RusLit';
const ruslitRev = '4509680428729da225a73a22008133660f92bb7e';
const rsd = 'nevmenandr/RSD';
const rsdRev = '506c235531eaf8dc74303e36bed0f9448a509088';
const rsdFolder = 'author/fiction/period/19-2/nonbrevia/corpus/';

const authors = {
  Blok: 'Александр Блок',
  Bryusov: 'Валерий Брюсов',
  Chekhov: 'Антон Чехов',
  Dostoevsky: 'Фёдор Достоевский',
  Gogol: 'Николай Гоголь',
  Gorky: 'Максим Горький',
  Herzen: 'Александр Герцен',
  Lermontov: 'Михаил Лермонтов',
  Nekrasov: 'Николай Некрасов',
  Pushkin: 'Александр Пушкин',
  Tolstoy: 'Лев Толстой',
  Turgenev: 'Иван Тургенев'
};

// The file names in the catalogue occasionally differ from the title pages.
const corrected = new Map([
  ['Короткая', 'Кроткая'],
  ['Утро пемещика', 'Утро помещика'],
  ['К', 'К *** («Я помню чудное мгновенье…»)'],
  ['Палата №6', 'Палата № 6']
]);

function record(source, repo, rev, path, title, author) {
  const suffix = rev + '/' + path.split('/').map(encodeURIComponent).join('/');
  const id = source + '-' + createHash('sha256').update(suffix).digest('base64url').slice(0, 22);
  return {
    id, source, title, author, language: 'ru', format: 'txt', complete: true,
    url: 'https://github.com/' + repo + '/blob/' + suffix,
    readUrl: 'https://raw.githubusercontent.com/' + repo + '/' + suffix
  };
}

// Public-domain Russian originals. https://github.com/d0rj/RusLit#license
async function listRusLit(signal) {
  const response = await fetch('https://api.github.com/repos/' + ruslit + '/git/trees/' + ruslitRev + '?recursive=1', {
    signal, redirect: 'error',
    headers: { 'User-Agent': 'EposReader/0.1', Accept: 'application/vnd.github+json' }
  });
  if (!response.ok) throw new Error('RusLit HTTP ' + response.status);
  const data = await response.json();
  if (data?.truncated || !Array.isArray(data?.tree)) throw new Error('Incomplete RusLit index');
  const index = [];
  for (const file of data.tree) {
    if (file?.type !== 'blob' || file.mode !== '100644' || !(file.size > 0 && file.size <= 4_000_000)) continue;
    const match = /^(?:prose|publicism|poems)\/([a-zA-Z]+)\/([^/\\\p{Cc}]{1,200})\.txt$/u.exec(file.path);
    if (!match || !Object.hasOwn(authors, match[1])) continue;
    const title = corrected.get(match[2]) ?? match[2].replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const book = record('ruslit', ruslit, ruslitRev, file.path, title, authors[match[1]]);
    index.push({ book, size: file.size });
  }
  if (!index.length) throw new Error('Empty RusLit index');
  return index;
}

// Additional novels not in RusLit. Full public-domain texts from the Russian
// Stylometric Dataset by Boris Orekhov (https://github.com/nevmenandr/RSD).
const extra = [
  ['dostoevsky_prestuplenie', 'Преступление и наказание', authors.Dostoevsky],
  ['goncharov_oblomov', 'Обломов', 'Иван Гончаров'],
  ['goncharov_obryv', 'Обрыв', 'Иван Гончаров'],
  ['grigorovich_pereselentsy', 'Переселенцы', 'Дмитрий Григорович'],
  ['grigorovich_rybaki', 'Рыбаки', 'Дмитрий Григорович'],
  ['leskov_soboryane', 'Соборяне', 'Николай Лесков'],
  ['leskov_nekuda', 'Некуда', 'Николай Лесков'],
  ['leskov_nozhy', 'На ножах', 'Николай Лесков'],
  ['pisemsky_boyarshchina', 'Боярщина', 'Алексей Писемский'],
  ['pisemsky_tyufyak', 'Тюфяк', 'Алексей Писемский'],
  ['pomyalovsky_bursy', 'Очерки бурсы', 'Николай Помяловский'],
  ['pomyalovsky_molotov', 'Молотов', 'Николай Помяловский'],
  ['saltykov_golovlevy', 'Господа Головлёвы', 'Михаил Салтыков-Щедрин'],
  ['saltykov_pompadury', 'Помпадуры и помпадурши', 'Михаил Салтыков-Щедрин'],
  ['turgenev_nakanune', 'Накануне', authors.Turgenev],
  ['turgenev_nov', 'Новь', authors.Turgenev]
].map(([key, title, author]) => ({
  book: record('rsd', rsd, rsdRev, rsdFolder + key + '.txt', title, author), size: 0
}));

const normalize = s => s.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function find(index, q) {
  if (!q) return [];
  const terms = q.split(' ');
  const matches = [];
  for (const { book, size } of index) {
    const title = normalize(book.title);
    const tokens = (title + ' ' + normalize(book.author)).split(' ');
    if (!terms.every(t => tokens.some(token => token.startsWith(t)))) continue;
    const score = title === q ? 3 : title.startsWith(q) ? 2 : title.includes(q) ? 1 : 0;
    matches.push({ book, score, size });
  }
  return matches.sort((a, b) => b.score - a.score ||
    (a.score ? a.book.title.localeCompare(b.book.title, 'ru', { numeric: true }) : b.size - a.size)
  ).slice(0, 12).map(item => item.book);
}

let catalogue;
export async function classicTitles(signal) {
  const index = await listRusLit(signal);
  return [...index.sort((a,b)=>b.size-a.size),...extra].map(({book})=>[book.title,book.author]);
}
async function searchRusLit(query, signal) {
  const q = normalize(query);
  signal?.throwIfAborted();
  if (!q) return [];
  // Sharing the immutable tree across searches avoids one API call per keypress.
  // A failed first request must not permanently cache the failure.
  catalogue ??= listRusLit(signal).catch(error => {
    catalogue = undefined;
    throw error;
  });
  const index = await catalogue;
  signal?.throwIfAborted();
  return find(index, q);
}

export const providers = [
  { id: 'ruslit', label: 'Русская классика', search: searchRusLit },
  { id: 'rsd', label: 'Проза XIX века', async search(query, signal) {
    signal?.throwIfAborted();
    return find(extra, normalize(query));
  } }
];
