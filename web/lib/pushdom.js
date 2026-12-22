// Fixed CC0 archive edition. The server only reads the ZIP directory.
export const archive = 'https://dataverse.pushdom.ru/api/access/datafile/5915'
export const archiveLength = 97829899
const invalid = () => { throw new Error('Не удалось проверить полный текст Пушкинского Дома.') }

async function exactBytes(stream, length, signal) {
  const bytes = new Uint8Array(length)
  let position = 0
  for await (const chunk of stream) {
    signal?.throwIfAborted()
    if (position + chunk.length > length) invalid()
    bytes.set(chunk, position)
    position += chunk.length
  }
  if (position !== length) invalid()
  return bytes
}

export async function archiveRange(start, length, signal) {
  // Dataverse returns 200 even for a successful partial request. Never buffer
  // a full archive if a proxy or an older server ignores Range.
  const response = await fetch(archive, {
    signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: { Range: 'bytes=' + start + '-' + (start + length - 1) }
  })
  const size = response.headers.get('content-length')
  if (![200, 206].includes(response.status) || !response.body || (size !== null && Number(size) !== length)) {
    await response.body?.cancel()
    invalid()
  }
  return exactBytes(response.body, length, signal)
}

const table = Uint32Array.from({length: 256}, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

export async function readPushdom(readUrl, signal) {
  if (typeof readUrl !== 'string' || !readUrl.startsWith(archive + '#')) invalid()
  const match = /^offset=(\d{1,8})&size=(\d{1,7})&length=(\d{1,7})&crc=(\d{1,10})$/.exec(readUrl.slice(archive.length + 1))
  if (!match) invalid()
  const [offset, size, length, crc] = match.slice(1).map(Number)
  if (!size || size > 2000000 || !length || length > 6000000 || crc > 0xffffffff ||
      offset + size + 256 > archiveLength) invalid()
  const bytes = await archiveRange(offset, size + 256, signal)
  const view = new DataView(bytes.buffer)
  const nameSize = view.getUint16(26, true)
  const start = 30 + nameSize + view.getUint16(28, true)
  if (view.getUint32(0, true) !== 0x04034b50 || view.getUint16(6, true) !== 8 ||
      view.getUint16(8, true) !== 8 || start > 256 || view.getUint32(22, true) !== length) invalid()
  const path = new TextDecoder().decode(bytes.subarray(30, 30 + nameSize))
  if (!/^texts\/[\w.-]+\.txt$/.test(path)) invalid()
  const stream = new Blob([bytes.subarray(start, start + size)]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
  const text = await exactBytes(stream, length, signal)
  let sum = 0xffffffff
  for (const byte of text) sum = table[(sum ^ byte) & 255] ^ (sum >>> 8)
  if ((~sum >>> 0) !== crc) invalid()
  return new File([text], path.slice(6), {type: 'text/plain;charset=utf-8'})
}
