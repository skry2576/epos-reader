import test from 'node:test';
import assert from 'node:assert/strict';
import { WikiBooks } from '../web/lib/wikibooks.js';

const book = { pageid: 5, title: 'Роман' };
const pageTitle = 'Роман (Автор)';
const url = page => '/wiki/' + encodeURIComponent(page.replaceAll(' ', '_'));

test('Поиск по названию и автору отбрасывает дубли и отдельные главы', async t => {
  const match = { ns: 0, pageid: 5, title: pageTitle };
  t.mock.method(globalThis, 'fetch', async input => {
    const params = new URL(input).searchParams;
    assert.equal(params.get('origin'), '*');
    assert.equal(params.get('srsearch'), 'intitle:"автор" intitle:"роман"');
    return Response.json({ query: { prefixsearch: [match], search: [
      match, { ...match, pageid: 8, title: pageTitle + '/Глава I' },
      { ...match, pageid: 9, title: 'Роман' }
    ] } });
  });
  const books = await WikiBooks.search('Автор Роман');
  assert.deepEqual(books, [{ ...book, pageTitle, author: 'Автор', id: 'wiki-5', url: 'https://ru.wikisource.org' + url(pageTitle) }]);
});

// Minimal detached DOM fixture. These tests cover network batching and progress
// without requiring the browser or a DOM package in the Node server.
function fixture(t, count, lastStatus = 200) {
  const previous = globalThis.document;
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  globalThis.document = {
    createElement() {
      return {
        set innerHTML(html) {
          this.content = {
            querySelectorAll(selector) {
              if (selector.startsWith('a[href') && html === 'toc') {
                return Array.from({ length: count }, (_, i) => ({
                  getAttribute: () => url(pageTitle + '/Глава ' + (i + 1))
                }));
              }
              if (!selector.startsWith('h1,') || html === 'toc') return [];
              return [{ textContent: html, tagName: 'P', matches: () => false, querySelector: () => null }];
            }
          };
        }
      };
    }
  };
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => timer(fn, ms === 850 ? 0 : ms));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input, opts) => {
    assert.equal(new URL(input).searchParams.get('origin'), '*');
    calls++;
    if (calls === 1) return Response.json({ parse: { title: pageTitle, text: 'toc' } });
    if (calls > 2 && lastStatus !== 200) return new Response(null, { status: lastStatus });
    assert.equal(opts.method, 'POST');
    assert.equal(opts.body.get('contentmodel'), 'wikitext');
    const text = opts.body.get('text').replace(/\{\{:Роман \(Автор\)\/Глава (\d+)\}\}/g, 'Текст главы $1');
    return Response.json({ parse: { text } });
  });
  return () => calls;
}

test('Загрузка не обрывается после шестнадцатой главы', async t => {
  const calls = fixture(t, 41);
  const progress = [];
  const chapters = await WikiBooks.read(book, undefined, value => progress.push(value));
  assert.equal(calls(), 3);
  assert.equal(chapters.length, 41);
  assert.equal(chapters[0].title, 'Глава 1');
  assert.equal(chapters[40].paragraphs[0], 'Текст главы 41');
  assert.match(progress.at(-1), /41 из 41/);
});

test('При потере связи сохраняется явная пометка фрагмента', async t => {
  fixture(t, 41, 503);
  const chapters = await WikiBooks.read(book);
  assert.equal(chapters.length, 16);
  assert.equal(chapters[0].title, 'Отрывок · Глава 1');
});

test('Отмена пользователем не создаёт отрывок и останавливает запросы', async t => {
  const calls = fixture(t, 41);
  const controller = new AbortController();
  await assert.rejects(WikiBooks.read(book, controller.signal, value => {
    if (value.includes('16 из 41')) controller.abort();
  }), { name: 'AbortError' });
  assert.equal(calls(), 2);
});
