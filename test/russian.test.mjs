import test from 'node:test';
import assert from 'node:assert/strict';
import { providers } from '../server/russian.mjs';

const byId = Object.fromEntries(providers.map(p => [p.id, p]));
const claim = value => ({ mainsnak: { datavalue: { value } } });

test('ФантЛаб — запрос, авторы, корректные карточки без повторов и отрывков', async t => {
  const signal = new AbortController().signal;
  const sample = { work_id: 569, rusname: 'Пикник на обочине', all_autor_rusname: 'Аркадий и Борис Стругацкие',
    year: 1972, markcount: 4512, midmark: [8.6] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.signal, signal);
    assert.equal(url.origin + url.pathname, 'https://api.fantlab.ru/search-works');
    assert.equal(url.searchParams.get('q'), 'Пикник & обочина');
    assert.equal(url.searchParams.get('onlymatches'), '1');
    return Response.json([
      sample, sample, { ...sample, work_id: '123/../../' },
      { ...sample, work_id: 1, name_eng: 'excerpt' },
      { ...sample, work_id: 2, name_eng: 'cycle' },
      { work_id: 42, name: 'Dune', all_autor_name: 'Frank Herbert', year: 0, markcount: -1 },
    ]);
  });
  const books = await byId.fantlab.search(' Пикник & обочина ', signal);
  assert.deepEqual(books, [
    { id: 'fl-569', title: sample.rusname, author: sample.all_autor_rusname, year: '1972',
      url: 'https://fantlab.ru/work569', source: 'fantlab', popularity: 4512 },
    { id: 'fl-42', title: 'Dune', author: 'Frank Herbert', url: 'https://fantlab.ru/work42', source: 'fantlab' },
  ]);
});

test('Викиданные — отбор книг, получение авторов одним запросом и отсев экранизаций', async t => {
  const signal = new AbortController().signal;
  const book = {
    labels: { ru: { value: 'Дюна' } },
    claims: {
      P31: [claim({ id: 'Q7725634' })],
      P50: [claim({ id: 'Q7934' }), { ...claim({ id: 'Q42' }), rank: 'deprecated' }],
      P407: [claim({ id: 'Q1860' })],
      P577: [claim({ time: '+1965-00-00T00:00:00Z', precision: 9 })],
    },
  };
  const movie = { ...book, claims: { ...book.claims, P31: [claim({ id: 'Q11424' })] } };
  const stub = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, 'https://www.wikidata.org');
    assert.equal(options.signal, signal);
    const p = url.searchParams;
    if (p.get('action') === 'query') {
      assert.equal(p.get('srsearch'), '"Дюна" haswbstatement:P50');
      return Response.json({ query: { search: [{ title: 'Q190192' }, { title: 'Q60834962' }, { title: '../' }] } });
    }
    if (p.get('props') === 'labels|claims') {
      assert.equal(p.get('ids'), 'Q190192|Q60834962');
      return Response.json({ entities: { Q190192: book, Q60834962: movie } });
    }
    assert.equal(p.get('ids'), 'Q7934');
    return Response.json({ entities: { Q7934: { labels: { ru: { value: 'Фрэнк Герберт' } } } } });
  });
  assert.deepEqual(await byId.wikidata.search('«Дюна»', signal), [
    { id: 'wd-Q190192', title: 'Дюна', author: 'Фрэнк Герберт', source: 'wikidata',
      year: '1965', url: 'https://www.wikidata.org/wiki/Q190192', language: 'en' },
  ]);
  assert.equal(stub.mock.callCount(), 3);
});

test('Пустой результат отличим от недоступности источника', async t => {
  t.mock.method(globalThis, 'fetch', async url =>
    Response.json(url.hostname === 'api.fantlab.ru' ? [] : { query: { search: [] } }));
  for (const p of providers) assert.deepEqual(await p.search('нет совпадений'), []);
});

test('Поставщики не скрывают лимиты, сетевые сбои и ошибки API', async t => {
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }));
  for (const p of providers) await assert.rejects(p.search('роман'), /429/);
  stub.mock.mockImplementation(async () => { throw new Error('network error'); });
  for (const p of providers) await assert.rejects(p.search('роман'), /network error/);
  stub.mock.mockImplementation(async () => Response.json({ error: { code: 'ratelimited' } }));
  for (const p of providers) await assert.rejects(p.search('роман'), /ошибка поиска/);
});
