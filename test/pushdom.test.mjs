import test from 'node:test'
import assert from 'node:assert/strict'
import {crc32, deflateRawSync} from 'node:zlib'
import {pushdom} from '../server/pushdom.mjs'
import {archive, archiveLength, readPushdom} from '../web/lib/pushdom.js'

const text = Buffer.from('Белые ночи\n\nНочь первая\n\nБыла чудная ночь…\n\nКонец.')
const compressed = deflateRawSync(text)
const name = 'texts/dostoyevskiy.belyye_nochi.txt'
const offset = 12822510
const url = archive + '#offset=' + offset + '&size=' + compressed.length + '&length=' + text.length + '&crc=' + crc32(text)

function directory() {
  const tail = Buffer.alloc(65536)
  const entryLength = 46 + name.length
  const end = tail.subarray(-22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(entryLength, 12)
  end.writeUInt32LE(archiveLength - 22 - entryLength, 16)
  const entry = tail.subarray(-22 - entryLength, -22)
  entry.writeUInt32LE(0x02014b50)
  entry.writeUInt16LE(8, 8)
  entry.writeUInt16LE(8, 10)
  entry.writeUInt32LE(crc32(text), 16)
  entry.writeUInt32LE(compressed.length, 20)
  entry.writeUInt32LE(text.length, 24)
  entry.writeUInt16LE(name.length, 28)
  entry.writeUInt32LE(offset, 42)
  entry.write(name, 46)
  return tail
}

function record() {
  const bytes = Buffer.alloc(compressed.length + 256)
  bytes.writeUInt32LE(0x04034b50)
  bytes.writeUInt16LE(8, 6)
  bytes.writeUInt16LE(8, 8)
  bytes.writeUInt32LE(text.length, 22)
  bytes.writeUInt16LE(name.length, 26)
  bytes.write(name, 30)
  compressed.copy(bytes, 30 + name.length)
  return bytes
}

test('Pushdom indexes only metadata and the ZIP directory, then reads one complete text', async t => {
  const requests = t.mock.method(globalThis, 'fetch', async (uri, options) => {
    if (uri !== archive) {
      assert.equal(uri, 'https://dataverse.pushdom.ru/api/access/datafile/6870?format=original')
      return new Response('filename\tauthor\n' + name.slice(6) + '\tДостоевский, Фёдор Михайлович\t1821\t1881\t\tБелые ночи\nmissing.txt\tАвтор\t\t\t\tБелые ночи')
    }
    if (options.headers.Range === 'bytes=97764363-97829898') return new Response(directory())
    assert.equal(options.headers.Range, 'bytes=' + offset + '-' + (offset + compressed.length + 255))
    return new Response(record(), {status: 200})
  })
  assert.deepEqual(await pushdom.search('Белые ночи', undefined, 'en'), [])
  assert.equal(requests.mock.callCount(), 0)
  const books = await pushdom.search('белые ноч', undefined, 'ru')
  assert.equal(books.length, 1)
  assert.equal(books[0].readUrl, url)
  assert.equal(books[0].author, 'Фёдор Михайлович Достоевский')
  assert.deepEqual(await pushdom.search('федор достоевский', undefined, 'all'), books)
  assert.equal(requests.mock.callCount(), 2)
  const file = await readPushdom(books[0].readUrl)
  assert.equal(file.name, name.slice(6))
  assert.equal(await file.text(), text.toString())
  assert.equal(requests.mock.callCount(), 3)
})

test('Pushdom rejects foreign hosts, paths and invalid byte ranges before network access', async t => {
  const requests = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected fetch'))
  for (const bad of [url.replace('.ru/', '.ru.example/'), url.replace('5915', '5916'),
    url.replace(String(offset), '97829898'), url.replace(/size=\d+/, 'size=0'),
    url.replace(/length=\d+/, 'length=6000001'), url + '&crc=0']) {
    await assert.rejects(readPushdom(bad))
  }
  assert.equal(requests.mock.callCount(), 0)
})

test('Pushdom never exposes a corrupt, oversized or partial book', async t => {
  let range = record()
  t.mock.method(globalThis, 'fetch', async () => new Response(range, {status: 206}))
  await assert.rejects(readPushdom(url.replace(/crc=\d+/, 'crc=0')))
  range = record().subarray(1)
  await assert.rejects(readPushdom(url))
  range = Buffer.concat([record(), Buffer.alloc(1)])
  await assert.rejects(readPushdom(url))
  range = record()
  range.writeUInt32LE(0)
  await assert.rejects(readPushdom(url))
})
