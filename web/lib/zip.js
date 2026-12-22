// Only decompress the selected book, chapter or page. Nothing is written to the filesystem.
const MB=1024*1024
const large='Слишком большой или сложный архив.'
const protectedBook='Архив защищён паролем.'
const damaged='Не удалось прочитать EPUB или ZIP. Проверьте целостность файла.'
const fail=message=>{throw Error(message)}
const lut=Uint32Array.from({length:256},(_,i)=>{
 for(let n=0;n<8;n++)i=(i>>>1)^((i&1)?0xedb88320:0)
 return i
})
function checked(bytes,expected){
 let crc=0xffffffff
 for(let n=0;n<bytes.length;n++)crc=(crc>>>8)^lut[(crc^bytes[n])&255]
 if(((crc^0xffffffff)>>>0)!==expected)fail(damaged)
 return bytes
}

export function archive(bytes, budget = 64 * MB) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = at => view.getUint16(at, true), u32 = at => view.getUint32(at, true);
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65557); end--) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
  }
  if (end < Math.max(0, bytes.length - 65557) || u32(end + 4) !== 0) fail(damaged);
  const count = u16(end + 10);
  let pos = u32(end + 16);
  if (count > 5000 || pos + u32(end + 12) > end) fail(large);
  const files = new Map();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  const dos = new TextDecoder('ibm866');
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) fail(damaged);
    const n = u16(pos + 28);
    const path = bytes.subarray(pos + 46, pos + 46 + n);
    let name;
    try { name = decoder.decode(path); }
    catch { name = dos.decode(path); }
    if (!name || /[\\\u0000-\u001f]|(^|\/)\.\.($|\/)|^\//.test(name)) fail(damaged);
    if (files.has(name) || n > 2048) fail(damaged);
    files.set(name, { crc:u32(pos + 16), flags: u16(pos + 8), method: u16(pos + 10), packed: u32(pos + 20),
      size: u32(pos + 24), at: u32(pos + 42) });
    pos += 46 + n + u16(pos + 30) + u16(pos + 32);
    if (pos > end) fail(damaged);
  }
  const get = async (name, cap = 8 * MB) => {
    const entry = files.get(name);
    if (!entry) fail(damaged);
    const { flags, method, packed, size, at } = entry;
    if (flags & 1) fail(protectedBook);
    if (size > cap || (budget -= Math.max(size, packed)) < 0) fail(large);
    if (at + 30 > end || u32(at) !== 0x04034b50) fail(damaged);
    const start = at + 30 + u16(at + 26) + u16(at + 28);
    if (start + packed > end) fail(damaged);
    const raw = bytes.subarray(start, start + packed);
    if (method === 0 && packed === size) return checked(raw, entry.crc);
    if (method !== 8) fail('Этот метод сжатия ZIP не поддерживается.');
    let inflater;
    try { inflater = new DecompressionStream('deflate-raw'); }
    catch { fail('Обновите браузер для чтения сжатых ZIP.'); }
    const reader = new Blob([raw]).stream().pipeThrough(inflater).getReader();
    const out = new Uint8Array(size);
    let written = 0;
    while (true) {
      const { done, value } = await reader.read().catch(() => fail(damaged));
      if (done) break;
      if (written + value.length > size) { await reader.cancel(); fail(damaged); }
      out.set(value, written);
      written += value.length;
    }
    if (written !== size) fail(damaged);
    return checked(out, entry.crc);
  };
  get.files = [...files].map(([name,{size,flags}],index)=>({name,size,index,locked:!!(flags&1)}));
  get.has = name => files.has(name);
  return get;
}
