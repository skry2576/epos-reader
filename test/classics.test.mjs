import { test } from 'node:test';
import assert from 'node:assert/strict';

let fixture = 0;
async function adapters() {
  const { providers } = await import('../server/classics.mjs?test=' + fixture++);
  return Object.fromEntries(providers.map(p => [p.id, p.search]));
}

const file = (path, size = 100) => ({ path, size, type: 'blob', mode: '100644' });
const tree = [
  file('prose/Dostoevsky/Белые ночи.txt'),
  file('poems/Pushkin/Я вас любил любовь ещё, быть может,....txt'),
  file('prose/Gogol/Мёртвые души.txt'),
  file('prose/Tolstoy/Война и мир. Том 2.txt', 3500),
  file('prose/Tolstoy/Война и мир. Том 1.txt', 3200),
  file('prose/Chekhov/Палата №6.txt')
];

test('Classics queries share one metadata request. Only the client gets the CORS download URL', async t => {
  const { ruslit } = await adapters();
  const mock = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.match(url, /^https:\/\/api\.github\.com\/repos\/d0rj\/RusLit\/git\/trees\/[a-f\d]{40}\?recursive=1$/);
    assert.equal(opts.redirect, 'error');
    return Response.json({ tree });
  });
  const [[book], volumes] = await Promise.all([ruslit('мертвые души Гоголь'), ruslit('Война и мир')]);
  assert.equal(book.source, 'ruslit');
  assert.equal(book.title, 'Мёртвые души');
  assert.equal(book.author, 'Николай Гоголь');
  assert.equal(book.language, 'ru');
  assert.equal(book.format, 'txt');
  assert.equal(book.complete, true);
  assert.match(book.id, /^ruslit-[\w-]{1,90}$/);
  assert.match(book.url, /^https:\/\/github\.com\/d0rj\/RusLit\/blob\/[\da-f]{40}\//);
  assert.match(decodeURIComponent(book.readUrl), /^https:\/\/raw\.githubusercontent\.com\/d0rj\/RusLit\/[\da-f]{40}\/prose\/Gogol\/Мёртвые души\.txt$/);
  assert.deepEqual(volumes.map(v => v.title), ['Война и мир. Том 1', 'Война и мир. Том 2']);
  assert.equal((await ruslit('Палата № 6'))[0].title, 'Палата № 6');
  assert.equal((await ruslit('Федор Достое'))[0].title, 'Белые ночи');
  assert.deepEqual(await ruslit('Внешний запрос'), []);
  assert.equal(mock.mock.callCount(), 1);
});

test('Only regular Russian text files within supported directories enter the catalogue', async t => {
  const { ruslit } = await adapters();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ tree: [
    ...tree,
    file('prose/Other/Гоголь.txt'),
    file('prose/Gogol/../../abc.txt'),
    file('prose/Gogol/bad\\file.txt'),
    file('prose/Gogol/empty.txt', 0),
    file('prose/Gogol/long.txt', 4_000_001),
    file('prose/Gogol/info.csv'),
    file('data/Gogol/title.txt'),
    { ...file('prose/Gogol/link.txt'), mode: '120000' }
  ] }));
  assert.deepEqual((await ruslit('Гоголь')).map(b => b.title), ['Мёртвые души']);
});

test('Catalogue query can be cancelled and failed requests are retried on a new search', async t => {
  const { ruslit } = await adapters();
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ tree }));
  mock.mock.mockImplementationOnce(async () => new Response(null, { status: 429 }));
  mock.mock.mockImplementationOnce(async () => Response.json({ truncated: true, tree }), 1);
  await assert.rejects(ruslit('Толстой', AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(ruslit('Толстой'), /429/);
  await assert.rejects(ruslit('Толстой'), /Incomplete/);
  assert.equal((await ruslit('Толстой')).length, 2);
  assert.equal(mock.mock.callCount(), 3);
});

test('RSD provides independent links for selected public-domain novels without fetching content', async t => {
  const { rsd } = await adapters();
  t.mock.method(globalThis, 'fetch', () => assert.fail('Search must not download any book'));
  const [book] = await rsd('наказание достоевский');
  assert.equal(book.title, 'Преступление и наказание');
  assert.equal(book.source, 'rsd');
  assert.equal(book.format, 'txt');
  assert.equal(book.complete, true);
  assert.match(book.readUrl, /^https:\/\/raw\.githubusercontent\.com\/nevmenandr\/RSD\/[\da-f]{40}\/author\/fiction\/period\/19-2\/nonbrevia\/corpus\/dostoevsky_prestuplenie\.txt$/);
  assert.equal((await rsd('Господа Головлевы'))[0].author, 'Михаил Салтыков-Щедрин');
  assert.deepEqual(await rsd(' '), []);
});
