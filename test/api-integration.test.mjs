import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../server/main.mjs';
import { createSearch } from '../server/search.mjs';

const book = { id: 'b-1', title: 'Белые ночи', author: 'Фёдор Достоевский', url: 'https://example.org/1' };
const catalog = search => ({ id: 'test', label: 'Каталог', search });

async function serve(t, sources) {
  const search = createSearch(sources, 5000);
  const server = await createApp({ dbPath: ':memory:', search });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  return (route, init) => fetch(base + route, { signal: AbortSignal.timeout(5000), ...init });
}

async function json(response, status = 200) {
  assert.equal(response.status, status);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

test('JSON search normalizes filenames, validates rows and shares the cache across cleaned queries', async t => {
  const calls = [];
  const api = await serve(t, [catalog(async (query, signal, language) => {
    calls.push({ query, language, cancellable: signal instanceof AbortSignal });
    return [
      book, book, { ...book, id: 'bad/id' }, { ...book, id: 'bad-url', url: 'http://example.org' },
      { ...book, id: 'missing-title', title: '' }
    ];
  })]);
  assert.deepEqual(await json(await api('health')), { ok: true });
  assert.deepEqual(await json(await api('sources')), [{ id: 'test', label: 'Каталог' }]);
  for (const q of ['  Белые   ночи.book ', 'Белые ночи .MoBi', 'Белые ночи']) {
    const result = await json(await api('search?' + new URLSearchParams({ q })));
    assert.equal(result.query, 'Белые ночи');
    assert.deepEqual(result.sources, [{ id: 'test', label: 'Каталог', ok: true, books: [{ ...book, source: 'test' }] }]);
  }
  assert.deepEqual(calls, [{ query: 'Белые ночи', language: 'ru', cancellable: true }]);
});

test('language reaches the provider and separates cached results for identical queries', async t => {
  const calls = [];
  const api = await serve(t, [catalog(async (q, signal, lang) => {
    calls.push(lang);
    return [{ ...book, language: lang }];
  })]);
  const languages = ['ru', 'en', 'de', 'fr', 'uk', 'all'];
  for (const lang of [...languages, 'ru']) {
    const result = await json(await api('search?q=Test.book&lang=' + lang));
    assert.equal(result.sources[0].books[0].language, lang);
  }
  assert.deepEqual(calls, languages);
});

test('NDJSON sends the first result before other sources finish and isolates a failed provider', async t => {
  const gate = Promise.withResolvers();
  const api = await serve(t, [
    { id: 'slow', label: 'Медленный', async search() { await gate.promise; return []; } },
    catalog(async (q, signal, lang) => [{ ...book, title: q, language: lang }]),
    { id: 'offline', label: 'Недоступный', async search() { await gate.promise; throw Error('private error'); } }
  ]);
  const response = await api('search?q=Night.mobi&lang=en&stream=1');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/x-ndjson/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  // A transport chunk can split a JSON record or contain several of them.
  async function nextPacket() {
    while (!pending.includes('\n')) {
      const { value, done } = await reader.read();
      if (done) { assert.equal(pending, ''); return null; }
      pending += value;
    }
    const i = pending.indexOf('\n');
    const line = pending.slice(0, i);
    pending = pending.slice(i + 1);
    return JSON.parse(line);
  }
  try {
    const first = await nextPacket();
    assert.equal(first.id, 'test');
    assert.equal(first.books[0].title, 'Night');
    assert.equal(first.books[0].language, 'en');
  } finally {
    gate.resolve();
  }
  const rest = [await nextPacket(), await nextPacket()].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(rest, [
    { id: 'offline', label: 'Недоступный', ok: false, books: [] },
    { id: 'slow', label: 'Медленный', ok: true, books: [] }
  ]);
  assert.equal(await nextPacket(), null);
});

test('invalid search input is rejected before the catalog is contacted, even in stream mode', async t => {
  let calls = 0;
  const api = await serve(t, [catalog(async () => { calls++; return []; })]);
  for (const query of ['', 'q=+', 'q=x', 'q=.book', 'q=a.mobi', 'q=' + 'x'.repeat(101),
    'q=test&lang=xx', 'q=.mobi&stream=1', 'q=test&lang=xx&stream=1']) {
    const { error } = await json(await api('search?' + query), 400);
    assert.ok(error);
  }
  await json(await api('search?q=test', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403);
  assert.equal(calls, 0);
});

test('search leaves the shelf empty until the reader adds a book, and sessions stay independent', async t => {
  const api = await serve(t, [catalog(async () => [book])]);
  const response = await api('state');
  const first = await json(response);
  assert.deepEqual(first.library, []);
  assert.deepEqual(first.progress, {});
  assert.deepEqual(first.bookmarks, []);
  assert.equal(first.settings.language, 'ru');
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const read = async () => json(await api('state', { headers: { cookie } }));
  const search = await json(await api('search?q=book', { headers: { cookie } }));
  const saved = search.sources[0].books[0];
  assert.deepEqual(await read(), first);
  const headers = { cookie, 'Content-Type': 'application/json' };
  await json(await api('library', { method: 'POST', headers, body: JSON.stringify(saved) }));
  await json(await api('settings', { method: 'PATCH', headers, body: '{"language":"de"}' }));
  const another = await api('state');
  assert.notEqual(another.headers.get('set-cookie').split(';')[0], cookie);
  assert.deepEqual(await json(another), first);
  assert.deepEqual((await read()).library, [saved]);
  assert.equal((await read()).settings.language, 'de');
});

test('torrent POST needs a matching loopback origin and explicit header, an expired key is renewable',async t=>{
 const api=await serve(t,[])
 const headers={'Content-Type':'application/x-bittorrent','X-Epos-Download':'1'}
 await json(await api('torrent?index=0',{method:'POST',headers,body:'invalid'}),403)
 await json(await api('torrent?index=0',{method:'POST',headers:{...headers,Origin:'https://example.org'},body:'invalid'}),403)
 const origin=new URL((await api('health')).url).origin
 await json(await api('torrent?index=0',{method:'POST',headers:{'Content-Type':'application/x-bittorrent',Origin:origin},body:'invalid'}),403)
 await json(await api('torrent?index=0',{method:'POST',headers:{...headers,Origin:origin},body:'invalid'}),422)
 await json(await api('files/rutor/12/9-'+ '0'.repeat(40)),410)
 await json(await api('files/unknown/123'),404)
 await json(await api('files/rutor/https%3A%2F%2F127.0.0.1'),404)
})
