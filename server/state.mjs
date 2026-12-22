import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const YEAR_SECONDS = 365 * 24 * 3600;
const BODY_LIMIT = 32 * 1024;

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function check(ok, field) {
  if (!ok) throw new RequestError(400, 'Некорректное поле «' + field + '».');
}

function text(value, name, limit, required = false) {
  if (value == null && !required) return null;
  check(typeof value === 'string' && value.length <= limit && value.trim() &&
    value.isWellFormed() && !/[\u0000-\u001f]/.test(value), name);
  return value.trim();
}

function id(value) {
  check(typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value), 'id');
  return value;
}

function link(value, field) {
  const path = text(value, field, 4096);
  if (!path) return null;
  // Links are metadata for the client. The state service never retrieves them.
  const parsed = URL.parse(path, 'https://local.invalid');
  check(parsed && /^(?:https?:\/\/|\/(?!\/))/i.test(path) &&
    !path.includes('\\') && !parsed.username && !parsed.password, field);
  return path;
}

function fingerprint(value, name) {
  if (value == null) return null;
  check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), name);
  return value;
}

function bookData(data) {
  const { pageid, year, complete } = data;
  check(pageid == null || (Number.isSafeInteger(pageid) && pageid > 0), 'pageid');
  check(complete == null || typeof complete === 'boolean', 'complete');
  // Explicit allowlist: never persist chapters or the file supplied by a reader.
  return {
    id: id(data.id), title: text(data.title, 'title', 500, true),
    author: text(data.author, 'author', 320, true), source: text(data.source, 'source', 80, true),
    url: link(data.url, 'url'), readUrl: link(data.readUrl, 'readUrl'),
    pageid: pageid ?? null, pageTitle: text(data.pageTitle, 'pageTitle', 512),
    language: text(data.language, 'language', 48), format: text(data.format, 'format', 80),
    year: Number.isSafeInteger(year) ? year : text(year, 'year', 80),
    complete: complete == null ? null : Number(complete),
    fileHash: fingerprint(data.fileHash, 'fileHash'), fileTag: fingerprint(data.fileTag, 'fileTag')
  };
}

function bookView(row) {
  for (const field of Object.keys(row)) if (row[field] === null) delete row[field];
  if ('complete' in row) row.complete = Boolean(row.complete);
  return row;
}

function position({ chapter, offset, percent }) {
  check(Number.isSafeInteger(chapter) && chapter >= 0, 'chapter');
  check(Number.isSafeInteger(offset) && offset >= 0, 'offset');
  check(Number.isFinite(percent) && percent >= 0 && percent <= 100, 'percent');
  return { chapter, offset, percent };
}

function locator(data) {
  if (data == null) return null;
  check(typeof data === 'object' && !Array.isArray(data), 'locator');
  const result = {};
  for (const key of ['page','chapter','paragraph','offset']) {
    const n=data[key];
    if (Number.isSafeInteger(n) && n>=0 && n<1e8) result[key]=n;
  }
  for (const key of ['unplaced','approx','pending','withoutPercent']) if (data[key] === true) result[key]=true;
  return Object.keys(result).length ? JSON.stringify(result) : null;
}
function pointView(row) {
  if (row?.locator) row.locator=JSON.parse(row.locator);
  else if (row) delete row.locator;
  return row;
}

function newSettings(current, patch) {
  const rules = {
    theme: v => ['light', 'dark'].includes(v),
    font: v => ['serif', 'sans'].includes(v),
    size: v => Number.isInteger(v) && v >= 15 && v <= 28,
    spacing: v => Number.isFinite(v) && v >= 1.3 && v <= 2,
    paper: v => ['white', 'sepia', 'dark'].includes(v),
    language: v => ['ru', 'en', 'de', 'fr', 'uk', 'pl', 'all'].includes(v)
  };
  check(Object.keys(patch).length > 0, 'settings');
  for (const [name, value] of Object.entries(patch)) {
    check(Object.hasOwn(rules, name), 'settings');
    check(rules[name](value), name);
  }
  return { ...current, ...patch };
}

async function jsonBody(req, limit = BODY_LIMIT) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Требуется Content-Type application/json.');
  }
  const limitError = new RequestError(413, 'Запрос превышает ' + (limit / 1024) + ' КБ.');
  if (Number(req.headers['content-length']) > limit) throw limitError;
  let size = 0;
  const chunks = [];
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > limit) throw limitError;
    chunks.push(part);
  }
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new RequestError(400, 'Не удалось разобрать JSON.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new RequestError(400, 'Нужен JSON-объект.');
  return data;
}

const SCHEMA = `
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS sessions (
    uid INTEGER PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);

  CREATE TABLE IF NOT EXISTS settings (
    uid INTEGER PRIMARY KEY REFERENCES sessions ON DELETE CASCADE,
    theme TEXT NOT NULL DEFAULT 'light', font TEXT NOT NULL DEFAULT 'serif',
    size INTEGER NOT NULL DEFAULT 19, spacing REAL NOT NULL DEFAULT 1.55, paper TEXT NOT NULL DEFAULT 'white',
    language TEXT NOT NULL DEFAULT 'ru'
  ) STRICT;
  CREATE TABLE IF NOT EXISTS library (
    uid INTEGER NOT NULL REFERENCES sessions ON DELETE CASCADE,
    id TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, source TEXT NOT NULL,
    url TEXT, readUrl TEXT, pageid INTEGER, pageTitle TEXT, language TEXT, format TEXT, year ANY,
    complete INTEGER CHECK (complete IN (0, 1)), fileHash TEXT, fileTag TEXT, isDemo INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (uid, id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS progress (
    uid INTEGER NOT NULL, bookId TEXT NOT NULL, chapter INTEGER NOT NULL, offset INTEGER NOT NULL,
    percent REAL NOT NULL, updatedAt INTEGER NOT NULL, locator TEXT, isDemo INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (uid, bookId),
    FOREIGN KEY (uid, bookId) REFERENCES library(uid, id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS bookmarks (
    uid INTEGER NOT NULL, id TEXT NOT NULL, bookId TEXT NOT NULL,
    chapter INTEGER NOT NULL, offset INTEGER NOT NULL, percent REAL NOT NULL,
    quote TEXT NOT NULL, createdAt INTEGER NOT NULL, locator TEXT, PRIMARY KEY (uid, id),
    FOREIGN KEY (uid, bookId) REFERENCES library(uid, id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX IF NOT EXISTS bookmarks_book ON bookmarks(uid, bookId);
`;

function migrate(db) {
  // Earlier versions inserted six sample rows without URLs and one placeholder
  // position. Mark only those old records, never new additions of the same books.
  const missing = (table, column) => !db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (missing('settings', 'language')) {
      db.exec("ALTER TABLE settings ADD COLUMN language TEXT NOT NULL DEFAULT 'ru'");
    }
    if (missing('library', 'fileHash')) db.exec('ALTER TABLE library ADD COLUMN fileHash TEXT');
    if (missing('library', 'fileTag')) db.exec('ALTER TABLE library ADD COLUMN fileTag TEXT');
    if (missing('library', 'isDemo')) db.exec(`
      ALTER TABLE library ADD COLUMN isDemo INTEGER NOT NULL DEFAULT 0;
      UPDATE library SET isDemo = 1 WHERE source = 'sample' AND url IS NULL
        AND id IN ('odyssey', 'white', 'anna', 'hero', 'iliad', 'crime');
    `);
    if (missing('progress', 'locator')) db.exec('ALTER TABLE progress ADD COLUMN locator TEXT');
    if (missing('bookmarks', 'locator')) db.exec('ALTER TABLE bookmarks ADD COLUMN locator TEXT');
    if (missing('progress', 'isDemo')) db.exec(`
      ALTER TABLE progress ADD COLUMN isDemo INTEGER NOT NULL DEFAULT 0;
      UPDATE progress SET isDemo = 1 WHERE bookId = 'odyssey' AND chapter = 7 AND offset = 0 AND percent = 28
        AND uid IN (SELECT uid FROM library WHERE id = 'odyssey' AND isDemo = 1);
    `);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const METHODS = new Map([
  ['/api/state', 'GET'], ['/api/library', 'POST'], ['/api/library/:id', 'DELETE'],
  ['/api/progress/:id', 'PUT'], ['/api/bookmarks', 'POST'], ['/api/bookmarks/:id', 'DELETE'],
  ['/api/settings', 'PATCH'], ['/api/transfer', 'POST']
]);
const tokenHash = token => createHash('sha256').update(token).digest('hex');

export function createState(dbPath, {localProfile = false} = {}) {
  const db = new DatabaseSync(dbPath, { timeout: 3000 });
  try {
    db.exec(SCHEMA);
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  const statements = new Map();
  function sql(query) {
    if (!statements.has(query)) statements.set(query, db.prepare(query));
    return statements.get(query);
  }
  const fields = 'id, title, author, source, url, readUrl, pageid, pageTitle, language, format, year, complete, fileHash, fileTag';
  const visible = `FROM library b WHERE b.uid = ? AND (
    b.isDemo = 0
    OR EXISTS (SELECT 1 FROM progress p WHERE p.uid = b.uid AND p.bookId = b.id AND p.isDemo = 0)
    OR EXISTS (SELECT 1 FROM bookmarks m WHERE m.uid = b.uid AND m.bookId = b.id)
  )`;
  const books = db.prepare('SELECT ' + fields + ' ' + visible + ' ORDER BY b.rowid DESC');
  const putBook = db.prepare(`
    INSERT INTO library (uid, ${fields})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (uid, id) DO UPDATE SET
      title=excluded.title, author=excluded.author, source=excluded.source, url=excluded.url,
      readUrl=excluded.readUrl, pageid=excluded.pageid, pageTitle=excluded.pageTitle,
      language=excluded.language, format=excluded.format, year=excluded.year, complete=excluded.complete,
      fileHash=excluded.fileHash, fileTag=excluded.fileTag, isDemo=0
  `);
  const settings = uid => sql('SELECT theme, font, size, spacing, paper, language FROM settings WHERE uid = ?').get(uid);
  const hasBook = (uid, key) => sql('SELECT 1 ' + visible + ' AND b.id = ?').get(uid, key);
  function savePosition(uid, key, { chapter, offset, percent }) {
    return sql(`INSERT INTO progress (uid, bookId, chapter, offset, percent, updatedAt) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (uid, bookId) DO UPDATE SET chapter=excluded.chapter, offset=excluded.offset,
        percent=excluded.percent, updatedAt=excluded.updatedAt, locator=NULL, isDemo=0
      RETURNING chapter, offset, percent, updatedAt`).get(uid, key, chapter, offset, percent, Date.now());
  }

  // A transfer only accepts shelf metadata and short annotations. The device
  // keeps the selected files. Merge against the session's latest data inside
  // the same transaction, including when a list entry receives its file later.
  function transfer(uid, entry) {
    check(entry && typeof entry === 'object', 'entry');
    const bookId = id(entry.book?.id ?? entry.bookId);
    const previous = sql('SELECT ' + fields + ' ' + visible + ' AND b.id = ?').get(uid, bookId);
    const list = source => ['catalog', 'readera', 'goodreads'].includes(source);
    let book = previous;
    const attach = Boolean(previous && list(previous.source) && entry.book?.source === 'file');
    if (!previous || attach) {
      check(entry.book && /^(?:file|list)-/.test(bookId), 'book');
      book = bookData(entry.book);
      check((list(book.source) || book.source === 'file') && !book.url && !book.readUrl, 'source');
      if (!previous && sql('SELECT count(*) AS n ' + visible).get(uid).n >= 1000)
        throw new RequestError(409, 'В библиотеке уже 1000 книг.');
      putBook.run(uid, ...fields.split(', ').map(k => book[k]));
    }
    // A plain TXT or PDF often has no author. Only fill a missing value.
    if (entry.author && (book.source === 'file' || list(book.source)) && book.author === 'Автор не указан') {
      book.author = text(entry.author, 'author', 320, true);
      sql('UPDATE library SET author=? WHERE uid=? AND id=?').run(book.author, uid, bookId);
    }
    let point = pointView(sql('SELECT chapter, offset, percent, updatedAt, locator FROM progress WHERE uid=? AND bookId=? AND isDemo=0').get(uid,bookId));
    const oldPoint = point;
    const statusOnly = point?.updatedAt === 0 && point.percent === 0 && !point.chapter && !point.offset &&
      !['chapter','paragraph','page'].some(k => point.locator?.[k] != null);
    if (entry.progress && (!point || attach || statusOnly)) {
      const next = position(entry.progress);
      if (!point || statusOnly || point.percent === next.percent || point.locator?.withoutPercent) {
        // An import is not a reading event. Keep a recently opened book on top.
        const anchor = locator(entry.progress.locator);
        point = pointView({ ...next, updatedAt: point?.updatedAt || 0, locator:anchor });
        sql(`INSERT INTO progress (uid,bookId,chapter,offset,percent,updatedAt,locator) VALUES (?,?,?,?,?,?,?)
             ON CONFLICT(uid,bookId) DO UPDATE SET chapter=excluded.chapter,offset=excluded.offset,
             percent=excluded.percent,updatedAt=excluded.updatedAt,locator=excluded.locator,isDemo=0`).run(
          uid, bookId, point.chapter, point.offset, point.percent, point.updatedAt, anchor);
      }
    }
    const marks = [], incoming = entry.marks ?? [];
    check(Array.isArray(incoming) && incoming.length <= 2000, 'marks');
    let added = 0;
    for (const mark of incoming) {
      check(mark && typeof mark === 'object', 'mark');
      const {chapter, offset, percent} = position(mark);
      const anchor = locator(mark.locator);
      if (mark.id) {
        if (!attach) continue;
        // A placeholder had no text yet. Only its coordinates may change.
        const moved = sql(`UPDATE bookmarks SET chapter=?, offset=?, percent=?, locator=?
          WHERE uid=? AND bookId=? AND id=?
          RETURNING id, bookId, chapter, offset, percent, quote, createdAt, locator`).get(chapter, offset, percent, anchor, uid, bookId, id(mark.id));
        if (moved) marks.push(pointView(moved));
        continue;
      }
      const quote = text(mark.quote, 'quote', 1500, true);
      // Pending page-only marks can have identical captions and percentages.
      // They are distinct until their actual source coordinates also agree.
      const duplicate = sql(`SELECT 1 FROM bookmarks WHERE uid=? AND bookId=? AND quote=?
        AND chapter=? AND offset=? AND percent=? AND locator IS ?`).get(uid,bookId,quote,chapter,offset,percent,anchor);
      if (duplicate) continue;
      if (sql('SELECT count(*) AS n FROM bookmarks WHERE uid = ?').get(uid).n >= 2000)
        throw new RequestError(409, 'Уже добавлено 2000 закладок.');
      const tag = randomBytes(16).toString('hex');
      marks.push(pointView(sql(`INSERT INTO bookmarks (uid,id,bookId,chapter,offset,percent,quote,createdAt,locator) VALUES (?,?,?,?,?,?,?,?,?)
        RETURNING id, bookId, chapter, offset, percent, quote, createdAt, locator`)
        .get(uid,tag,bookId,chapter,offset,percent,quote,Date.now(),anchor)));
      added++;
    }
    return {book:bookView(book), progress:point, marks, added, created:!previous, attached:attach,
            advanced:point !== oldPoint};
  }

  function session(req) {
    // The Android process owns one private profile. WebView cookie expiry must
    // never orphan its library or progress.
    if (localProfile) {
      if (!sql('SELECT uid FROM sessions WHERE uid = 1').get()) {
        sql('INSERT INTO sessions (uid, tokenHash, expires) VALUES (1, ?, ?)').run('device', Number.MAX_SAFE_INTEGER);
        sql('INSERT INTO settings (uid) VALUES (1)').run();
      }
      return {uid: 1};
    }
    const token = req.headers.cookie?.match(/(?:^|;\s*)reader_sid=([\w-]{43})(?:;|$)/)?.[1];
    const now = Date.now();
    if (token) {
      const found = sql('SELECT uid FROM sessions WHERE tokenHash = ? AND expires > ?').get(tokenHash(token), now);
      if (found) return found;
    }
    sql('DELETE FROM sessions WHERE expires <= ?').run(now);
    const next = randomBytes(32).toString('base64url');
    const { uid } = sql(`INSERT INTO sessions (tokenHash, expires)
      VALUES (?, ?) RETURNING uid`).get(tokenHash(next), now + YEAR_SECONDS * 1000);
    sql('INSERT INTO settings (uid) VALUES (?)').run(uid);
    const cookie = 'reader_sid=' + next + '; Path=/api; HttpOnly; SameSite=Strict; Max-Age=' + YEAR_SECONDS +
      (req.socket.encrypted ? '; Secure' : '');
    return { uid, cookie };
  }

  function dispatch(uid, route, key, data) {
    if (route === '/api/transfer') {
      check(Array.isArray(data.entries) && data.entries.length > 0 && data.entries.length <= 50, 'entries');
      return {results: data.entries.map(entry => transfer(uid, entry))};
    }
    if (route === '/api/state') {
      const positions = sql('SELECT bookId, chapter, offset, percent, updatedAt, locator FROM progress WHERE uid = ? AND isDemo = 0').all(uid);
      return {
        library: books.all(uid).map(bookView),
        progress: Object.fromEntries(positions.map(({ bookId, ...point }) => [bookId, pointView(point)])),
        bookmarks: sql(`SELECT id, bookId, chapter, offset, percent, quote, createdAt, locator
          FROM bookmarks WHERE uid = ? ORDER BY rowid DESC`).all(uid).map(pointView),
        settings: settings(uid)
      };
    }
    if (route === '/api/library') {
      const book = bookData(data);
      if (!hasBook(uid, book.id) && sql('SELECT count(*) AS n ' + visible).get(uid).n >= 1000) {
        throw new RequestError(409, 'В библиотеке уже 1000 книг.');
      }
      putBook.run(uid, ...fields.split(', ').map(k => book[k]));
      return bookView(book);
    }
    if (route === '/api/library/:id') {
      sql('DELETE FROM library WHERE uid = ? AND id = ?').run(uid, key);
      return { ok: true };
    }
    if (route === '/api/bookmarks/:id') {
      sql('DELETE FROM bookmarks WHERE uid = ? AND id = ?').run(uid, key);
      return { ok: true };
    }
    if (route === '/api/settings') {
      const next = newSettings(settings(uid), data);
      sql(`UPDATE settings SET theme=?, font=?, size=?, spacing=?, paper=?, language=? WHERE uid=?`)
        .run(next.theme, next.font, next.size, next.spacing, next.paper, next.language, uid);
      return next;
    }
    const bookId = key ?? id(data.bookId);
    const point = position(data);
    if (!hasBook(uid, bookId)) throw new RequestError(404, 'Книги нет в библиотеке.');
    if (route === '/api/progress/:id') return savePosition(uid, bookId, point);
    const quote = data.quote ?? '';
    check(typeof quote === 'string' && quote.isWellFormed() && !quote.includes('\0') && quote.length <= 1500, 'quote');
    if (sql('SELECT count(*) AS n FROM bookmarks WHERE uid = ?').get(uid).n >= 2000) {
      throw new RequestError(409, 'Уже добавлено 2000 закладок.');
    }
    const bookmarkId = randomBytes(16).toString('hex');
    return sql(`INSERT INTO bookmarks (uid,id,bookId,chapter,offset,percent,quote,createdAt) VALUES (?, ?, ?, ?,
      ?, ?, ?, ?)
      RETURNING id, bookId, chapter, offset, percent, quote, createdAt`).get(uid, bookmarkId, bookId, point.chapter, point.offset, point.percent, quote, Date.now());
  }

  async function handle(req, res, pathname) {
    const match = /^\/api\/(library|bookmarks|progress)\/([^/]+)$/.exec(pathname);
    const route = match ? '/api/' + match[1] + '/:id' : pathname;
    const method = METHODS.get(route);
    if (!method) return false;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method !== method) {
        res.setHeader('Allow', method);
        throw new RequestError(405, 'Метод не поддерживается.');
      }
      if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
        throw new RequestError(403, 'Откройте приложение на этом же сайте.');
      }
      const key = match ? id(match[2]) : null;
      const data = method === 'GET' || method === 'DELETE' ? null : await jsonBody(req, route === '/api/transfer' ? 512 * 1024 : BODY_LIMIT);
      // Never hold a transaction while receiving the body. A new session and all
      // its defaults are visible only after the requested operation succeeds.
      db.exec('BEGIN IMMEDIATE');
      let result, cookie;
      try {
        const user = session(req);
        cookie = user.cookie;
        result = dispatch(user.uid, route, key, data);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      if (cookie) res.setHeader('Set-Cookie', cookie);
      res.statusCode = route === '/api/bookmarks' ? 201 : 200;
      res.end(JSON.stringify(result));
    } catch (error) {
      req.resume();
      if (error instanceof RequestError) {
        res.statusCode = error.status;
        res.end(JSON.stringify({ error: error.message }));
      } else {
        console.error('Ошибка хранилища читателя:', error.code || error.name);
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'Не удалось обратиться к библиотеке.' }));
      }
    }
    return true;
  }
  function close() {
    statements.clear();
    db.close();
  }
  return { handle, close };
}
