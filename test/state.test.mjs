import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createState } from '../server/state.mjs';

const defaults = { theme: 'light', font: 'serif', size: 19, spacing: 1.55, paper: 'white', language: 'ru' };
const book = {
  id: 'wiki-123', title: 'Книга', author: 'Автор', source: 'wiki',
  pageid: 123, pageTitle: 'Книга (Автор)', url: 'https://ru.wikisource.org/wiki/Книга',
  readUrl: '/api/read/wiki-123', language: 'ru', format: 'text', year: 1889, complete: false
};
const point = { chapter: 2, offset: 17, percent: 22.5 };
const mark = { ...point, bookId: book.id, quote: 'Первые строки' };

async function fixture(t, persist = false) {
  const dir = persist ? mkdtempSync(join(tmpdir(), 'reader-')) : null;
  const path = dir ? join(dir, 'state.sqlite') : ':memory:';
  let store = createState(path);
  const server = createServer(async (req, res) => {
    const matched = await store.handle(req, res, new URL(req.url, 'http://localhost').pathname);
    if (!matched) res.writeHead(404).end('not handled');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
    if (dir) { unlinkSync(path); rmdirSync(dir); }
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/';
  function reader(cookie = '') {
    async function call(method, route, body, expected = 200, headers = {}) {
      const response = await fetch(url + route, {
        method, headers: { cookie, 'Content-Type': 'application/json; charset=utf-8', ...headers },
        body: body instanceof ReadableStream || typeof body === 'string' ? body : JSON.stringify(body),
        duplex: 'half'
      });
      const data = await response.json();
      assert.equal(response.status, expected, method + ' ' + route + ' ' + JSON.stringify(data).slice(0, 250));
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.match(response.headers.get('content-type'), /^application\/json/);
      if (expected >= 400) assert.equal(typeof data.error, 'string');
      const next = response.headers.get('set-cookie');
      if (next) {
        assert.match(next, /HttpOnly/);
        assert.match(next, /SameSite=Strict/);
        cookie = next.split(';')[0];
      }
      return data;
    }
    return { call, state: () => call('GET', 'state'), cookie: () => cookie };
  }
  return { reader, url, path, restart() { store.close(); store = createState(path); } };
}

test('initial state, new anonymous cookie, method handling and router fallthrough', async t => {
  const { reader, url } = await fixture(t);
  const unrecognized = 'reader_sid=' + 'A'.repeat(43);
  const user = reader(unrecognized);
  const state = await user.state();
  assert.notEqual(user.cookie(), unrecognized);
  assert.match(user.cookie(), /^reader_sid=[\w-]{43}$/);
  assert.deepEqual(state, { library: [], progress: {}, bookmarks: [], settings: defaults });
  assert.deepEqual(await user.state(), state);
  await user.call('GET', 'library', undefined, 405);
  assert.equal(await (await fetch(url + 'search?q=book')).text(), 'not handled');
});

test('metadata only, updated positions, settings, bookmarks and persistence after reopening SQLite', async t => {
  const { reader, restart } = await fixture(t, true);
  const a = reader();
  const added = await a.call('POST', 'library', { ...book, chapters: ['не сохранять'], raw: 'file' });
  assert.deepEqual(added, book);
  await a.call('PUT', 'progress/' + book.id, { ...point, percent: 10 });
  const progress = await a.call('PUT', 'progress/' + book.id, point);
  assert.deepEqual(progress, { ...point, updatedAt: progress.updatedAt });
  assert.ok(Number.isSafeInteger(progress.updatedAt));
  const bookmark = await a.call('POST', 'bookmarks', mark, 201);
  assert.deepEqual(bookmark, { ...mark, id: bookmark.id, createdAt: bookmark.createdAt });
  assert.ok(bookmark.id && Number.isSafeInteger(bookmark.createdAt));
  const edited = { ...book, year: 'XIX век', complete: true, title: 'Книга — новое издание' };
  await a.call('POST', 'library', edited);
  assert.deepEqual(await a.call('PATCH', 'settings', { font: 'sans', size: 28 }), { ...defaults, font: 'sans', size: 28 });
  for (const language of ['ru', 'de', 'fr', 'uk', 'all', 'en']) {
    assert.equal((await a.call('PATCH', 'settings', { language })).language, language);
  }
  const settings = { theme: 'dark', font: 'sans', size: 28, spacing: 1.3, paper: 'sepia', language: 'en' };
  assert.deepEqual(await a.call('PATCH', 'settings', { spacing: 1.3, theme: 'dark', paper: 'sepia' }), settings);
  restart();
  const after = await a.state();
  assert.deepEqual(after.settings, settings);
  assert.equal(after.library.length, 1);
  assert.deepEqual(after.library[0], edited);
  assert.deepEqual(after.bookmarks, [bookmark]);
  assert.deepEqual(after.progress[book.id], progress);

  assert.deepEqual(await a.call('DELETE', 'bookmarks/' + bookmark.id), { ok: true });
  assert.deepEqual((await a.state()).bookmarks, []);
  await a.call('POST', 'bookmarks', mark, 201);
  assert.deepEqual(await a.call('DELETE', 'library/' + book.id), { ok: true });
  const cleared = await a.state();
  assert.deepEqual(cleared.bookmarks, []);
  assert.ok(!cleared.library.some(b => b.id === book.id));
  assert.ok(!cleared.progress[book.id]);
  assert.deepEqual(cleared.progress, {});
});

test('legacy shelf hides only untouched samples and placeholder progress without deleting rows', async t => {
  const { reader, path, restart } = await fixture(t, true);
  const a = reader();
  await a.call('PATCH', 'settings', { theme: 'dark' });
  await a.call('POST', 'library', book);
  const db = new DatabaseSync(path);
  try {
    // Reproduce the previous schema in this disposable test database.
    db.exec(`
      ALTER TABLE settings DROP COLUMN language;
      ALTER TABLE library DROP COLUMN isDemo;
      ALTER TABLE progress DROP COLUMN isDemo;
      ALTER TABLE progress DROP COLUMN locator;
      ALTER TABLE bookmarks DROP COLUMN locator;
      ALTER TABLE library DROP COLUMN fileHash;
      ALTER TABLE library DROP COLUMN fileTag;
      INSERT INTO library (uid, id, title, author, source, url) VALUES
        (1,'odyssey','Одиссея','Гомер','sample',NULL),
        (1,'white','Белые ночи','Достоевский','sample',NULL),
        (1,'anna','Анна Каренина','Толстой','sample',NULL),
        (1,'hero','Герой нашего времени','Лермонтов','sample',NULL),
        (1,'iliad','Илиада','Гомер','sample','https://ru.wikisource.org/wiki/Илиада'),
        (1,'crime','Преступление и наказание','Достоевский','sample',NULL);
      INSERT INTO progress VALUES (1,'odyssey',7,0,28,1), (1,'white',0,0,0,2);
      INSERT INTO bookmarks VALUES (1,'mine','hero',1,2,15,'Цитата',3);
    `);
    restart();
    const state = await a.state();
    assert.deepEqual(state.library.map(b => b.id), ['iliad', 'hero', 'white', book.id]);
    assert.deepEqual(state.progress, { white: { chapter: 0, offset: 0, percent: 0, updatedAt: 2 } });
    assert.equal(state.bookmarks[0].id, 'mine');
    assert.deepEqual(state.settings, { ...defaults, theme: 'dark' });
    assert.equal(db.prepare('SELECT count(*) AS n FROM library').get().n, 7);
    assert.equal(db.prepare('SELECT count(*) AS n FROM progress').get().n, 2);
    await a.call('POST', 'library', { id: 'odyssey', title: 'Одиссея', author: 'Гомер', source: 'sample' });
    assert.equal((await a.state()).progress.odyssey, undefined);
    const actual = await a.call('PUT', 'progress/odyssey', { chapter: 7, offset: 0, percent: 28 });
    restart();
    const refreshed = await a.state();
    assert.deepEqual(refreshed.progress.odyssey, actual);
    assert.ok(refreshed.library.some(b => b.id === 'odyssey'));
    assert.deepEqual(refreshed.bookmarks, state.bookmarks);
  } finally { db.close(); }
});

test('separate readers can use the same book ID without sharing or deleting any data', async t => {
  const { reader } = await fixture(t);
  const a = reader(), b = reader();
  await a.call('POST', 'library', book);
  await a.call('PUT', 'progress/' + book.id, point);
  const bookmark = await a.call('POST', 'bookmarks', mark, 201);
  await a.call('PATCH', 'settings', { size: 15, spacing: 2, paper: 'dark' });
  const before = await a.state();
  const bInitial = await b.state();
  assert.notEqual(a.cookie(), b.cookie());
  assert.deepEqual(bInitial.settings, defaults);
  assert.deepEqual(bInitial.bookmarks, []);
  assert.ok(!bInitial.progress[book.id]);
  await b.call('PUT', 'progress/' + book.id, point, 404);
  await b.call('POST', 'bookmarks', mark, 404);
  await b.call('POST', 'library', { ...book, title: 'Другая книга' });
  await b.call('DELETE', 'bookmarks/' + bookmark.id);
  await b.call('DELETE', 'library/' + book.id);
  assert.deepEqual((await b.state()).library, []);
  assert.deepEqual(await a.state(), before);
});

test('quotas apply per reader and an expired session cannot recover the old state', async t => {
  const { reader, path } = await fixture(t, true);
  const a = reader();
  await a.call('PATCH', 'settings', { theme: 'dark' });
  const oldCookie = a.cookie();
  // Seed a full shelf without calling HTTP thousands of times.
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 1000)
      INSERT INTO library(uid, id, source, title, author)
        SELECT uid, 'book-' || n, 'sample', 'Title', 'Author' FROM sessions, numbers;
      WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 2000)
      INSERT INTO bookmarks(uid, id, bookId, chapter, offset, percent, quote, createdAt)
        SELECT uid, 'mark-' || n, 'book-1', 0, n, 0, '', 0 FROM sessions, numbers;
    `);
    await a.call('POST', 'library', book, 409);
    await a.call('POST', 'library', { ...book, id: 'book-1' });
    await a.call('POST', 'bookmarks', { ...mark, bookId: 'book-1' }, 409);
    db.exec('UPDATE sessions SET expires = 0');
    const fresh = await a.state();
    assert.notEqual(a.cookie(), oldCookie);
    assert.deepEqual(fresh.settings, defaults);
    assert.equal(fresh.library.length, 0);
    assert.deepEqual(fresh.bookmarks, []);
    assert.equal(db.prepare('SELECT count(*) AS n FROM bookmarks').get().n, 0);
    await a.call('POST', 'library', book);
    await a.call('POST', 'bookmarks', mark, 201);
  } finally {
    db.close();
  }
});

test('reject malformed bodies and large streams without modifying existing data', async t => {
  const { reader } = await fixture(t);
  const a = reader();
  const before = await a.state();
  for (const payload of ['[1,2]', 'null', '', '{"invalid"']) {
    await a.call('POST', 'library', payload, 400);
  }
  await a.call('POST', 'library', book, 415, { 'Content-Type': 'text/plain' });
  await a.call('POST', 'library', book, 403, { 'Sec-Fetch-Site': 'cross-site' });
  const oversized = 'а'.repeat(17_000);
  await a.call('POST', 'library', { title: oversized }, 413);
  const stream = new ReadableStream({ start(c) {
    c.enqueue(Buffer.from('{"title":"'));
    c.enqueue(Buffer.from(oversized));
    c.enqueue(Buffer.from('"}'));
    c.close();
  } });
  await a.call('POST', 'library', stream, 413);
  assert.deepEqual(await a.state(), before);
});

test('reject invalid metadata, references and positions, roll back invalid settings', async t => {
  const { reader } = await fixture(t);
  const a = reader();
  await a.call('POST', 'library', book);
  const before = await a.state();
  for (const invalid of [
    { id: 'x/y' }, { id: 'x'.repeat(101) }, { author: '' }, { title: null }, { source: 5 },
    { url: 'javascript:void(0)' }, { readUrl: '//example.com' }, { pageid: 0 }, { complete: 1 }, { year: [] }
  ]) await a.call('POST', 'library', { ...book, ...invalid }, 400);
  await a.call('DELETE', 'library/invalid%20id', undefined, 400);
  for (const invalid of [{ chapter: -1 }, { offset: 1.1 }, { percent: 101 }, { percent: '80' }]) {
    await a.call('PUT', 'progress/' + book.id, { ...point, ...invalid }, 400);
    await a.call('POST', 'bookmarks', { ...mark, ...invalid }, 400);
  }
  await a.call('POST', 'bookmarks', { ...mark, quote: 'а'.repeat(1501) }, 400);
  for (const invalid of [
    { theme: 'dark', size: 29 }, { size: 14 }, { paper: 'blue' }, { font: 'mono' },
    { theme: 'day' }, { spacing: 1.2 }, { spacing: 2.1 }, { unknown: 'option' }, { constructor: {} },
    { language: 'es' }, { language: null }
  ]) await a.call('PATCH', 'settings', invalid, 400);
  assert.deepEqual(await a.state(), before);
});

test('A transfer binds a file to a placeholder once, retaining the reading position and notes on restart',async t=>{
 const {reader,restart}=await fixture(t,true)
 const within=reader(),other=reader()
 const listing={id:'list-77',source:'readera',title:'Дорога',author:'Ирина Петрова',fileTag:'a'.repeat(64)}
 const progress={chapter:0,offset:0,percent:37,locator:{pending:true}}
 const imported={book:listing,progress,marks:[{...progress,quote:'Выделенная строка'}]}
 const send=async entry=>(await within.call('POST','transfer',{entries:[entry]})).results[0]
 const start=await send(imported)
 assert.equal(start.created,true)
 assert.equal(start.added,1)
 assert.equal(start.progress.locator.pending,true)
 assert.equal((await send(imported)).added,0)
 restart()
 const a=await within.state()
 assert.deepEqual(a.library,[listing])
 assert.equal(a.bookmarks.length,1)
 assert.deepEqual((await other.state()).library,[])
 const file={...listing,source:'file',complete:true,fileHash:'b'.repeat(64)}
 const moved={...point,percent:37,locator:{approx:true}}
 const change=await send({book:file,progress:moved,marks:[{id:a.bookmarks[0].id,chapter:2,offset:12,percent:28,locator:undefined}]})
 assert.equal(change.attached,true)
 assert.equal(change.progress.offset,17)
 assert.equal(change.added,0)
 assert.equal(change.marks[0].offset,12)
 assert.equal(change.marks[0].quote,'Выделенная строка')
 assert.equal(change.marks[0].locator,undefined)
 const latest=await within.call('PUT','progress/list-77',{chapter:5,offset:50,percent:84})
 await send({book:listing,progress})
 restart()
 const result=await within.state()
 assert.equal(result.library.length,1)
 assert.equal(result.library[0].source,'file')
 assert.equal(result.library[0].fileHash,file.fileHash)
 assert.deepEqual(result.progress['list-77'],latest)
 assert.equal(result.bookmarks.length,1)
 assert.equal(result.bookmarks[0].id,a.bookmarks[0].id)
 assert.equal(result.bookmarks[0].offset,12)
})
test('Invalid transfers cannot inject sources, persist file paths or leave half a batch on the shelf',async t=>{
 const a=(await fixture(t)).reader()
 const item={source:'catalog',id:'list-a',title:'Тест',author:'Автор',path:'/private/book',chapters:[{title:'do not save'}]}
 for(const patch of [{source:'online'},{readUrl:'https://example.org/book'},{fileHash:'x'},{id:'__proto__'}]){
   await a.call('POST','transfer',{entries:[{book:item},{book:{...item,id:'list-b',...patch}}]},400)
   assert.equal((await a.state()).library.length,0)
 }
 await a.call('POST','transfer',{entries:[{book:item,marks:[{percent:300}]}]},400)
 assert.equal((await a.state()).library.length,0)
 await a.call('POST','transfer',{entries:[{book:item}]})
 assert.deepEqual((await a.state()).library,[{id:'list-a',title:'Тест',author:'Автор',source:'catalog'}])
})

test('Different source pages with identical captions remain distinct across repeated transfers',async t=>{
 const a=(await fixture(t)).reader()
 const book={id:'list-pages',source:'catalog',title:'Листья',author:'Анна'}
 const marks=[12,30,30].map(page=>({chapter:0,offset:0,percent:0,quote:'Закладка',locator:{pending:true,page,withoutPercent:true}}))
 const send=async()=>a.call('POST','transfer',{entries:[{book,marks}]})
 assert.equal((await send()).results[0].added,2)
 assert.equal((await send()).results[0].added,0)
 assert.deepEqual((await a.state()).bookmarks.map(m=>m.locator.page).sort(),[12,30])
})

test('Catalog authors and progress fill gaps but never replace a reader position or a known author',async t=>{
 const a=(await fixture(t)).reader()
 const book={id:'file-test',source:'file',title:'Мост',author:'Автор не указан'}
 const send=(entry)=>a.call('POST','transfer',{entries:[entry]})
 await send({book,progress:{chapter:0,offset:0,percent:0}})
 const fromList={bookId:book.id,author:'Анна',progress:{chapter:2,offset:14,percent:65}}
 await send(fromList)
 assert.equal((await a.state()).progress[book.id].percent,65)
 await a.call('PUT','progress/'+book.id,{chapter:0,offset:0,percent:0})
 await send({...fromList,author:'Сергей'})
 const saved=await a.state()
 assert.equal(saved.progress[book.id].percent,0)
 assert.equal(saved.library[0].author,'Анна')
})
