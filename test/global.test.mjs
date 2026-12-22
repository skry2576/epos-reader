import { test } from 'node:test';
import assert from 'node:assert/strict';

let fixture = 0;
async function sources(options = false) {
  const env = { GOOGLE_BOOKS_API_KEY: options ? 'test-key' : '', ENABLE_GUTENDEX: options ? '1' : '' };
  const restore = Object.entries(env).map(([key, value]) => {
    const original = process.env[key];
    process.env[key] = value;
    return () => original == null ? delete process.env[key] : process.env[key] = original;
  });
  try {
    // Fresh rate limits for each isolated test. No real credentials or network.
    const { providers } = await import('../server/global.mjs?test=' + fixture++);
    return Object.fromEntries(providers.map(p => [p.id, p.search]));
  } finally {
    restore.forEach(fn => fn());
  }
}

test('Open Library prefers the Russian edition and propagates AbortSignal', async t => {
  const { openlibrary } = await sources();
  const signal = AbortSignal.timeout(2_000);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.signal, signal);
    assert.equal(url.hostname, 'openlibrary.org');
    assert.equal(url.searchParams.get('q'), '(title:"дюна" OR author:"дюна")');
    assert.equal(url.searchParams.get('lang'), 'ru');
    assert.ok(url.searchParams.get('fields').split(',').includes('ratings_count'));
    return Response.json({ docs: [
      { key: '/works/OL25W', title: 'Dune', author_name: ['Frank Herbert'], first_publish_year: 1965, ratings_count: 23,
        editions: { docs: [{ key: '/books/OL124M', title: 'Дюна', language: ['rus'], publish_date: ['2000'] }] } },
      { key: '/works/OL25W', title: 'Дюна', editions: { docs: [{ key: '/books/OL124M' }] } },
      { key: '//unknown.example', title: 'Дюна' }
    ] });
  });
  assert.deepEqual(await openlibrary('«Дюна»', signal), [{
    id: 'ol-OL124M', source: 'openlibrary', title: 'Дюна', author: 'Frank Herbert',
    year: '2000', language: 'ru', url: 'https://openlibrary.org/books/OL124M', popularity: 23
  }]);
});

test('Open Library rate limit does not issue another request if the caller gives up', async t => {
  const { openlibrary } = await sources();
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ docs: [] }));
  await openlibrary('1984');
  const ac = new AbortController();
  const queued = openlibrary('1985', ac.signal);
  ac.abort();
  await assert.rejects(queued, { name: 'AbortError' });
  assert.equal(mock.mock.callCount(), 1);
});

test('Apple Books returns up to twelve canonical book links without previews or artwork', async t => {
  const { applebooks } = await sources();
  const ebook = {
    trackId: 99, trackName: 'Атомные привычки', artistName: 'Джеймс Клир',
    kind: 'ebook', releaseDate: '2022-03-01T08:00:00Z', trackViewUrl: 'https://unknown.example/id99',
    previewUrl: 'https://unknown.example/preview.epub', userRatingCount: 11, averageUserRating: 5
  };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('entity'), 'ebook');
    assert.equal(url.searchParams.get('term'), 'Атомные привычки');
    return Response.json({ results: [
      { ...ebook, kind: 'song' }, { ...ebook, trackId: '../bad' },
      ...Array.from({ length: 18 }, (_, i) => ({ ...ebook, trackId: ebook.trackId + i }))
    ] });
  });
  const books = await applebooks('Атомные привычки');
  assert.equal(books.length, 12);
  assert.deepEqual(books[0], {
    id: 'ab-99', title: 'Атомные привычки', author: 'Джеймс Клир', year: '2022',
    url: 'https://books.apple.com/us/book/id99', source: 'applebooks', popularity: 11
  });
});

test('Apple Books suggests a correction only when there is no exact match', async t => {
  const { applebooks } = await sources();
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [
    { kind: 'ebook', trackId: 100, trackName: 'Привычки' },
    { kind: 'ebook', trackId: 101, trackName: 'Атомные привычки. Издание 2' }
  ] }));
  assert.deepEqual((await applebooks('атомные привычки')).map(b => b.id), ['ab-101']);
  assert.equal((await applebooks('атмные привычки')).length, 2);
  for (let i = 2; i < 20; i++) await applebooks('Книга ' + i);
  await assert.rejects(applebooks('Книга 21'), /rate limit/);
  assert.equal(mock.mock.callCount(), 20);
});

test('Internet Archive searches titles and creators only, without injecting raw syntax', async t => {
  const { archive } = await sources();
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.hostname, 'archive.org');
    assert.match(url.searchParams.get('q'), /^mediatype:texts AND \(title:"толстой" OR creator:"толстой"\)/);
    assert.doesNotMatch(url.searchParams.get('q'), /mediatype:video/);
    return Response.json({ response: { docs: [
      { identifier: 'book.001', title: ['Анна\nКаренина'], language: ['rus', 'eng'], creator: 'Лев Толстой' },
      { identifier: '..', title: 'bad' }
    ] } });
  });
  const items = await archive('Толстой" OR mediatype:video');
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://archive.org/details/book.001');
  assert.equal(items[0].title, 'Анна Каренина');
  assert.match(items[0].id, /^[\w-]{1,100}$/);
  assert.equal(items[0].language, 'ru');
  assert.equal(items[0].readUrl, undefined);
});

test('Crossref matches translated titles, ignores journal articles and irrelevant references', async t => {
  const { crossref } = await sources();
  const book = { type: 'book', DOI: '10.12737/1077332', title: ['Mathematical analysis'],
    'original-title': ['Математический анализ'], author: [{ given: 'Андрей', family: 'Пантелеев' }],
    published: { 'date-parts': [[2020]] } };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('filter'), 'type:book');
    return Response.json({ message: { items: [
      { ...book, type: 'journal-article', DOI: '10.1000/99' }, book,
      { type: 'book', DOI: '10.1000/100', title: ['Посторонний текст'] }
    ] } });
  });
  const items = await crossref('Математический анализ');
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://doi.org/10.12737/1077332');
  assert.equal(items[0].title, 'Математический анализ');
  assert.equal(items[0].author, 'Андрей Пантелеев');
  assert.equal(items[0].year, '2020');
});

test('ISBN is normalized for Open Library, Crossref, Archive and Google Books', async t => {
  const { openlibrary, crossref, archive, googlebooks } = await sources(true);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url.searchParams.get('q') || url.searchParams.get('filter'));
    return Response.json({ docs: [], message: { items: [] }, response: { docs: [] }, totalItems: 0 });
  });
  for (const search of [openlibrary, crossref, archive, googlebooks]) {
    assert.deepEqual(await search('ISBN 978-0-13-235088-4'), []);
  }
  assert.deepEqual(requests, [
    'isbn:9780132350884', 'type:book,isbn:9780132350884',
    'mediatype:texts AND isbn:9780132350884', 'isbn:9780132350884'
  ]);
});

test('Google Books and Gutendex are opt-in and expose catalogue pages only', async t => {
  const defaults = await sources();
  assert.equal(defaults.googlebooks, undefined);
  assert.equal(defaults.gutendex, undefined);
  const { googlebooks, gutendex } = await sources(true);
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.hostname === 'www.googleapis.com') {
      assert.equal(url.searchParams.get('key'), 'test-key');
      return Response.json({ totalItems: 1, items: [
        { id: 'Book_1', volumeInfo: { title: 'Emma', authors: ['Jane Austen'], language: 'en' },
          accessInfo: { accessViewStatus: 'SAMPLE', epub: { isAvailable: true } } }
      ] });
    }
    return Response.json({ results: [
      { id: 158, title: 'Emma', media_type: 'Text', authors: [{ name: 'Austen, Jane' }],
        languages: ['en'], formats: { 'text/plain': 'https://example.com/unsafe' } }
    ] });
  });
  const [google] = await googlebooks('Emma');
  const [gutenberg] = await gutendex('Emma');
  assert.equal(google.url, 'https://books.google.com/books?id=Book_1');
  assert.equal(gutenberg.url, 'https://www.gutenberg.org/ebooks/158');
  assert.equal(gutenberg.author, 'Jane Austen');
  assert.equal(google.readUrl, undefined);
  assert.equal(gutenberg.readUrl, undefined);
});

test('Network failures, upstream HTTP errors and invalid payloads never become empty results', async t => {
  const adapters = await sources(true);
  t.mock.method(globalThis, 'fetch', async () => new Response('upstream text', { status: 429 }));
  for (const search of Object.values(adapters)) await assert.rejects(search('Дюна'), /HTTP 429/);
  globalThis.fetch.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
  await assert.rejects(adapters.archive('Дюна'), /offline/);
  globalThis.fetch.mock.mockImplementationOnce(async () => Response.json({ error: 'invalid query' }));
  await assert.rejects(adapters.archive('Дюна'), /invalid response/);
});
