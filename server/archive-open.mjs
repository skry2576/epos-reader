import { createHash } from 'node:crypto';

// Search is only a shortlist. Check current permissions and the individual file
// in the item metadata before linking it. https://archive.org/developers/md-read.html
const site = 'https://archive.org';
const contact = process.env.BOOK_SEARCH_CONTACT?.trim();
const headers = {
  Accept: 'application/json',
  'User-Agent': 'EposReader/0.1' + (contact ? ' (' + contact + ')' : ''),
};
export const languageFilters = { ru: ['rus'], en: ['eng'], uk: ['ukr'], fr: ['fre', 'fra'], de: ['ger', 'deu'] };
const publicDomain = /^https?:\/\/creativecommons\.org\/publicdomain\/(mark|zero)\/1\.0\/?$/i;
const restricted = /(?:^|[_-])(?:inlibrary|printdisabled|internetarchivebooks|books_to_borrow|restricted|lending|borrow|protected|browserlending)(?:$|[_-])/i;
const limit = 4_000_000;
const list = value => value == null ? [] : [value].flat();
const clean = value => typeof value === 'string' ? value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '';
export const flag = value => list(value).some(v => !/^(?:0|false|no|)$/i.test(String(v).trim()));

async function json(url, signal) {
  const response = await fetch(url, { headers, signal, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Internet Archive HTTP ' + response.status);
  }
  return response.json();
}

export function languageOf(item) {
  const codes = list(item.language);
  if (codes.length !== 1 || typeof codes[0] !== 'string' || !/^[a-z]{2,3}$/i.test(codes[0])) return;
  const code = new Intl.Locale(codes[0]).language;
  if (code?.length === 2) return code;
}

export function allowed(item, language, publicEdition=false) {
  const licenses = list(item?.licenseurl);
  if (!publicEdition && (licenses.length !== 1 || !publicDomain.test(licenses[0]))) return false;
  if (list(item.collection).some(c => restricted.test(c))) return false;
  if (flag(item['access-restricted-item']) || flag(item.is_dark) || flag(item.private) ||
      flag(item.is_lendable) || flag(item.restricted) || flag(item['access-restricted'])) return false;
  const code = languageOf(item);
  return !!code && (language === 'all' || code === language);
}

async function bookFor(hit, language, signal, publicEdition=false) {
  const id = hit.identifier;
  const data = await json(site + '/metadata/' + id, signal);
  const item = data?.metadata;
  if (!item || item.identifier !== id || item.mediatype !== 'texts' ||
      !allowed(item, language, publicEdition) || flag(data.is_dark) || flag(data.is_lendable) ||
      flag(data.lendingInfo?.is_lendable) || flag(data.lendingInfo?.is_printdisabled) ||
      !Array.isArray(data.files)) return;

  // A set of separate volume files must not be advertised as a single complete book.
  const plain = data.files.filter(f => f?.format === 'Text' && f.source === 'original' &&
    f.size > 0 && f.name?.toLowerCase().endsWith('.txt') && !/^(?:stub|readme|license|metadata)\./i.test(f.name));
  const files = plain.length===1 ? plain : data.files.filter(f => f?.format === 'DjVuTXT');
  if (files.length !== 1) return;
  const file = files[0], name = file.name;
  if (flag(file.private) || flag(file.restricted) || flag(file['access-restricted-item']) ||
      !/^[1-9]\d{0,6}$/.test(file.size) || Number(file.size) > limit ||
      typeof name !== 'string' || !name.isWellFormed() || name.length > 255 ||
      !/^[^\\/?#%\p{Cc}]+\.txt$/iu.test(name) || (file.format==='DjVuTXT' && !/_djvu\.txt$/i.test(name))) return;

  const title = clean(list(item.title)[0]);
  const author = list(item.creator).map(clean).filter(Boolean).slice(0, 4).join(', ');
  if (!title || !author || /(?:^|\s)(?:отрывок|фрагмент|excerpt|preview|sample)(?:\s|$)/i.test(title)) return;
  const year = /^\d{4}\b/.exec(String(item.date || item.year || hit.year || ''))?.[0];
  return {
    source: 'archiveopen',
    id: 'iao-' + createHash('sha256').update(id).digest('base64url').slice(0, 24),
    url: site + '/details/' + id,
    title, author, ...(year && { year }), language: languageOf(item),
    format: 'txt', readUrl: site + '/download/' + id + '/' + encodeURIComponent(name), complete: true,
  };
}

// Access on a work may come from an entirely different translation. Only use
// identifiers supplied by the specific public edition returned by Open Library.
export async function fileForEdition(edition, language, signal) {
  if (edition?.ebook_access !== 'public' || edition.has_fulltext === false ||
      !/^\/books\/OL\d{1,20}M$/.test(edition.key) || languageOf(edition) !== language) return;
  const identifier = list(edition.ia).find(id => typeof id === 'string' && /^[a-z\d][a-z\d._-]{0,99}$/i.test(id));
  if (!identifier) return;
  const record = await bookFor({identifier}, language, signal, true);
  if (!record) return;
  return { readUrl: record.readUrl, format: record.format, complete: true };
}

async function search(query, signal, language = 'ru') {
  const terms = query.match(/[\p{L}\p{M}\p{N}]+/gu)?.slice(0, 12);
  if (!terms?.length || (language !== 'all' && !Object.hasOwn(languageFilters, language))) return [];
  const timeout = AbortSignal.timeout(7500);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  combined.throwIfAborted();
  const criteria = ['mediatype:texts', 'format:DjVuTXT', 'licenseurl:*'];
  if (language !== 'all') criteria.push('(' + languageFilters[language].map(code => 'language:' + code).join(' OR ') + ')');
  for (const term of terms) {
    const fields = ['title:"' + term + '"', 'creator:"' + term + '"'];
    // Public-domain Russian editions frequently retain the final hard sign, e.g. «Миръ».
    if (/[бвгджзклмнпрстфхцчшщ]$/i.test(term) && (language === 'ru' || language === 'all')) {
      fields.push('title:"' + term + 'ъ"', 'creator:"' + term + 'ъ"');
    }
    criteria.push('(' + fields.join(' OR ') + ')');
  }

  const url = new URL(site + '/advancedsearch.php');
  url.search = new URLSearchParams({ q: criteria.join(' AND '), rows: 40, output: 'json' });
  for (const field of ['identifier', 'year', 'language', 'licenseurl', 'collection', 'access-restricted-item']) {
    url.searchParams.append('fl[]', field);
  }
  const data = await json(url, combined);
  if (!Array.isArray(data?.response?.docs)) throw new Error('Internet Archive: некорректный ответ');
  const candidates = new Map();
  for (const hit of data.response.docs) {
    if (typeof hit?.identifier !== 'string' || !/^[a-z\d][a-z\d._-]{0,99}$/i.test(hit.identifier) ||
        !allowed(hit, language)) continue;
    candidates.set(hit.identifier, hit);
    if (candidates.size === 4) break;
  }
  const result = await Promise.allSettled([...candidates.values()].map(hit => bookFor(hit, language, combined)));
  signal?.throwIfAborted();
  const books = result.flatMap(r => r.status === 'fulfilled' && r.value ? [r.value] : []);
  const failed = result.find(r => r.status === 'rejected');
  if (!books.length && failed) throw failed.reason;
  return books;
}

export const archiveOpen = { id: 'archiveopen', label: 'Internet Archive · OCR', search };
