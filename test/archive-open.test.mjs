import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveOpen } from '../server/archive-open.mjs';

const pdm = 'https://creativecommons.org/publicdomain/mark/1.0/';
const cc0 = 'http://creativecommons.org/publicdomain/zero/1.0/';
const hit = (identifier, fields = {}) => ({ identifier, year: 1903, licenseurl: pdm, language: 'rus', ...fields });
const file = { name: 'Текст книги_djvu.txt', format: 'DjVuTXT', size: '348612' };
const item = (entry, fields = {}) => ({
  metadata: { ...entry, title: 'Мысли мудрых людей на каждый день', creator: 'Лев Толстой', mediatype: 'texts', ...fields },
  files: [{ name: 'book.epub', format: 'EPUB' }, file],
});

function mockArchive(t, docs, metadata = d => item(d)) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, opts) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://archive.org');
    assert.equal(opts.redirect, 'error');
    assert.ok(opts.signal instanceof AbortSignal);
    calls.push(url);
    if (url.pathname === '/advancedsearch.php') return Response.json({ response: { docs } });
    assert.ok(url.pathname.startsWith('/metadata/'));
    const doc = docs.find(row => url.pathname === '/metadata/' + row.identifier);
    assert.ok(doc);
    const data = metadata(doc);
    return data instanceof Response ? data : Response.json(data);
  });
  return calls;
}

test('Internet Archive OCR — поиск и независимая проверка метаданных для PDM и CC0', async t => {
  const calls = mockArchive(t, [
    hit('Tolstoy_1903'), hit('Tolstoy_1903'), hit('Other.1903', { licenseurl: cc0 }),
    hit('no-license', { licenseurl: undefined }), hit('other-license', { licenseurl: 'https://creativecommons.org/licenses/by/4.0/' }),
    hit('noLanguage', { language: undefined }), hit('fr', { language: 'fre' }),
    hit('restricted', { collection: ['library', 'inlibrary'] }), hit('../bad')
  ]);
  const data = await archiveOpen.search('Мысли мудрых', AbortSignal.timeout(1000), 'ru');
  assert.equal(calls.length, 3);
  assert.ok(calls[0].searchParams.get('q').includes('language:rus'));
  assert.ok(calls[0].searchParams.get('q').includes('format:DjVuTXT'));
  assert.equal(data.length, 2);
  assert.match(data[0].id, /^iao-[A-Za-z0-9_-]+$/);
  assert.deepEqual(data[0], {
    source: 'archiveopen', id: data[0].id, url: 'https://archive.org/details/Tolstoy_1903',
    title: 'Мысли мудрых людей на каждый день', author: 'Лев Толстой', year: '1903',
    language: 'ru', format: 'txt', complete: true,
    readUrl: 'https://archive.org/download/Tolstoy_1903/' + encodeURIComponent(file.name)
  });
});

test('Проверяются актуальная лицензия, выдача в заём, ограничения доступа и язык издания', async t => {
  const docs = ['licence', 'loan', 'restricted', 'language'].map(id => hit(id));
  mockArchive(t, docs, doc => {
    switch (doc.identifier) {
      case 'licence': return item(doc, { licenseurl: 'https://creativecommons.org.evil.example/publicdomain/mark/1.0/' });
      case 'loan': return { ...item(doc), lendingInfo: { is_lendable: true } };
      case 'restricted': return item(doc, { 'access-restricted-item': 'true' });
      case 'language': return item(doc, { language: 'eng' });
    }
  });
  assert.deepEqual(await archiveOpen.search('Толстой', undefined, 'ru'), []);
});

test('Русский поиск учитывает дореформенное написание заголовка', async t => {
  const calls = mockArchive(t, []);
  assert.deepEqual(await archiveOpen.search('Война и мир'), []);
  const query = calls[0].searchParams.get('q');
  assert.match(query, /title:"мир"/);
  assert.match(query, /title:"миръ"/);
});

test('Не публикуются закрытые, слишком большие, многотомные и небезопасные файлы', async t => {
  const files = [[{ ...file, private: 'true' }], [{ ...file, size: 4000001 }], [file, file],
    [{ ...file, name: '../../book_djvu.txt' }]];
  const calls = mockArchive(t, Array.from({ length: 9 }, (_, i) => hit('copy-' + i)), doc => ({
    ...item(doc), files: files[Number(doc.identifier.at(-1))]
  }));
  assert.deepEqual(await archiveOpen.search('Толстой'), []);
  assert.equal(calls.length, 5);
});

test('Параметры запроса остаются текстом, доступная запись сохраняется при отдельном сбое', async t => {
  const calls = mockArchive(t, [hit('broken'), hit('french', { language: 'fre' })],
    h => h.identifier === 'broken' ? new Response(null, { status: 503 }) : item(h));
  const data = await archiveOpen.search('Толстой" OR collection:inlibrary', undefined, 'all');
  assert.ok(!calls[0].searchParams.get('q').includes('collection:inlibrary'));
  assert.equal(data.length, 1);
  assert.equal(data[0].language, 'fr');
});

test('Отмена не стартует загрузку, сбои API отличимы от пустой выдачи', async t => {
  const calls = mockArchive(t, [hit('slow')], () => new Response(null, { status: 429 }));
  await assert.rejects(archiveOpen.search('Толстой', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 0);
  await assert.rejects(archiveOpen.search('Толстой'), /429/);
});
