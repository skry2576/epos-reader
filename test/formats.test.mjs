import assert from 'node:assert/strict'
import test from 'node:test'
import {DOMParser} from '@xmldom/xmldom'
import {parseBook,bookResponse} from '../web/lib/import.js'
import {mobiData} from '../web/lib/decoder.js'
import {exportFile} from '../web/lib/export.js'
import {archive} from '../web/lib/zip.js'
import {rtfText} from '../web/lib/rtf.js'
import {word,odt,bundle,packed,fb2} from './fixtures.mjs'
globalThis.DOMParser=DOMParser
const file=(bytes,name='book.bin')=>new File([bytes],name)

test('multi-book ZIP offers just the books and extracts the chosen FB2 with author and chapters',async()=>{
 const book=await parseBook(file(bundle,'collection.zip'),{choose(items){
   assert.deepEqual(items.map(f=>f.name),['Книги/На берегу.fb2','book.docx'])
   return items[0]
 }})
 assert.equal(book.format,'fb2')
 assert.equal(book.title,'Утро на берегу')
 assert.equal(book.author,'Анна Иванова')
 assert.equal(book.chapters.length,2)
 assert.equal(book.language,'ru')
 await assert.rejects(parseBook(file(bundle)),/несколько книг/)
})
test('recognizes EPUB, FB2.ZIP, DOCX and ODT by their contents even when the advertised extension is wrong',async()=>{
 const book=await parseBook(file(packed({'Письмо.fb2':fb2}),'book.fb2.zip'))
 const epub=exportFile(book,book.chapters,'epub')
 const read=await parseBook(file(epub,'bundle.fb2'))
 assert.equal(read.format,'epub')
 assert.equal(read.title,book.title)
 assert.equal(read.author,book.author)
 assert.equal(read.chapters.at(-1).paragraphs.at(-1),book.chapters.at(-1).paragraphs.at(-1))
 const doc=await parseBook(file(word))
 assert.equal(doc.format,'docx')
 assert.equal(doc.title,'Путевые заметки')
 assert.equal(doc.chapters[0].paragraphs[0],'Тёплый вечер.')
 const office=await parseBook(file(odt))
 assert.equal(office.format,'odt')
 assert.equal(office.chapters[0].paragraphs[0],'Смотри на небо.')
})
test('CBZ page order is numeric and hidden files are excluded',async()=>{
 const cbz=file(packed({'10.png':'x','2.jpg':'y','__MACOSX/1.jpg':'z'}),'Комикс.cbz')
 const book=await parseBook(cbz)
 assert.equal(book.format,'cbz')
 assert.equal(book.chapters[0].file,cbz)
 assert.deepEqual(book.chapters[0].images,['2.jpg','10.png'])
})
test('archives reject path traversal, encrypted files, incorrect checksums and oversized entries',async()=>{
 assert.throws(()=>archive(packed({'../x.txt':'part'})))
 const bytes=packed({'data.txt':'text'})
 const pos=bytes.readUInt32LE(bytes.length-6)
 await assert.rejects(archive(bytes)('data.txt',1))
 bytes[pos+8]|=1
 await assert.rejects(archive(bytes)('data.txt'),/паролем/)
 bytes[pos+8]&=254
 bytes[pos+16]^=1
 await assert.rejects(archive(bytes)('data.txt'),/целостность/)
})
test('RTF code page, Unicode escapes and nested non-text destinations',()=>{
 const text=rtfText(Buffer.from(String.raw`{\rtf1\ansi\ansicpg1251{\fonttbl Hidden}{\*\comment Ignore}\'cf\'f0\'e8\'e2\'e5\'f2\par \u1044?\u1072?{\object test}}`))
 assert.equal(text.trim(),'Привет\nДа')
})
test('rejects encrypted MOBI before running the parser, and rejects an HTML error instead of a book',async()=>{
 const data=Buffer.alloc(160)
 data.write('BOOKMOBI',60);data.writeUInt16BE(1,76);data.writeUInt32BE(90,78)
 data.write('MOBI',106);data.writeUInt16BE(1,102)
 await assert.rejects(mobiData(file(data,'test.mobi')),/DRM/)
 await assert.rejects(bookResponse(new Response('login',{headers:{'Content-Type':'text/html'}})),/страница/)
 await assert.rejects(bookResponse(new Response('{"error":"Ошибка чтения"}',{status:502})),/Ошибка чтения/)
 const bytes=await bookResponse(new Response('Стихи'))
 assert.equal(await bytes.text(),'Стихи')
})
