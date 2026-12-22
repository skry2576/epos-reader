import {createHash} from 'node:crypto'
import {archive, archiveLength, archiveRange} from '../web/lib/pushdom.js'

// Пушкинский Дом, Корпус нарративной прозы XIX в. (CC0).
const dataset = 'https://doi.org/10.31860/openlit-2020.10-C004'
const metadata = 'https://dataverse.pushdom.ru/api/access/datafile/6870?format=original'
const tailLength = 65536
const normalize = value => value.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function directory(bytes) {
  const buf = Buffer.from(bytes.buffer)
  const end = buf.length - 22
  let pos = buf.readUInt32LE(end + 16) - (archiveLength - tailLength)
  if (buf.readUInt32LE(end) !== 0x06054b50 || pos < 0 || pos + buf.readUInt32LE(end + 12) !== end)
    throw Error('Invalid Pushdom directory')
  const links = new Map()
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    if (pos + 46 > end || buf.readUInt32LE(pos) !== 0x02014b50) throw Error('Invalid Pushdom entry')
    const nameSize = buf.readUInt16LE(pos + 28)
    const path = buf.toString('utf8', pos + 46, pos + 46 + nameSize)
    const offset = buf.readUInt32LE(pos + 42)
    const crc = buf.readUInt32LE(pos + 16)
    const size = buf.readUInt32LE(pos + 20)
    const length = buf.readUInt32LE(pos + 24)
    if (/^texts\/[\w.-]+\.txt$/.test(path) && buf.readUInt16LE(pos + 8) === 8 &&
        buf.readUInt16LE(pos + 10) === 8 && size && size <= 2000000 && length && length <= 6000000 &&
        offset + size + 256 <= archiveLength) {
      links.set(path.slice(6), archive + '#offset=' + offset + '&size=' + size + '&length=' + length + '&crc=' + crc)
    }
    pos += 46 + nameSize + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32)
  }
  if (pos !== end) throw Error('Incomplete Pushdom directory')
  return links
}

async function list(signal) {
  const [res, bytes] = await Promise.all([
    fetch(metadata, {signal, redirect: 'error'}),
    archiveRange(archiveLength - tailLength, tailLength, signal)
  ])
  if (!res.ok || Number(res.headers.get('content-length')) > 1000000) throw Error('Invalid Pushdom metadata')
  const links = directory(bytes)
  const books = []
  for (const row of (await res.text()).split(/\r?\n/).slice(1)) {
    const [file, name,,,, title,,,,,, year] = row.split('\t')
    const readUrl = links.get(file)
    if (!readUrl || !name || !title || /отрывок|фрагмент|сокращ[её]н|неокончен/iu.test(title)) continue
    const author = name.replace(/^([^,]+),\s*(.+)$/, '$2 $1')
    const id = 'pushdom-' + createHash('sha256').update(file).digest('base64url').slice(0, 22)
    books.push({id, title, author, source: 'pushdom', url: dataset, readUrl,
      language: 'ru', format: 'txt', complete: true, ...(/^\d{4}$/.test(year) && {year})})
  }
  if (!books.length) throw Error('Empty Pushdom catalogue')
  return books
}

let catalogue
export const pushdom = {
  id: 'pushdom', label: 'Пушкинский Дом',
  async search(query, signal, lang = 'ru') {
    const q = normalize(query)
    if (!q || !['ru', 'all'].includes(lang)) return []
    signal?.throwIfAborted()
    catalogue ??= list(signal).catch(error => { catalogue = undefined; throw error })
    const books = await catalogue
    signal?.throwIfAborted()
    const terms = q.split(' ')
    const rank = b => normalize(b.title) === q ? 2 : Number(normalize(b.title).startsWith(q))
    return books.filter(book => {
      const words = normalize(book.title + ' ' + book.author).split(' ')
      return terms.every(term => words.some(word => word.startsWith(term)))
    }).sort((a, b) => rank(b) - rank(a)).slice(0, 12)
  }
}
