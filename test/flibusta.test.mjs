import test from 'node:test'
import assert from 'node:assert/strict'
import {DOMParser} from '@xmldom/xmldom'
import {flibustaConfig as config} from '../server/flibusta.mjs'
import {opdsCatalog,parseFeed,coolConfig} from '../server/opds.mjs'
import {createSearch} from '../server/search.mjs'
import {canDownload,isTorrent,rankBooks} from '../web/lib/rank.js'
import {parseBook} from '../web/lib/import.js'
import {exportFile} from '../web/lib/export.js'
import {packed,fb2} from './fixtures.mjs'

const feed=(...entries)=>`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">${entries.join('')}</feed>`
const relation=(key='52',title='Северный путь')=>
 `<link href="/opds/sequencebooks/${key}" rel="related" type="application/atom+xml" title="Все книги серии &quot;${title}&quot;"/>`
const entry=(id='71',title='Утро на берегу',author='Иванова Анна',extra='')=>`<entry>
 <title>${title}</title><author><name>${author}</name></author>
 <dc:language>ru</dc:language><dc:format>fb2+zip</dc:format><dc:issued>1908</dc:issued>
 <link href="/b/${id}/fb2/opds" rel="http://opds-spec.org/acquisition/open-access" type="application/fb2+zip"/>
 <link href="/b/${id}" rel="alternate" type="text/html"/>
 <id>tag:book:bab01234567890abcdef0123456789ab</id>${extra}</entry>`
const adapter=(get,download)=>opdsCatalog(config,{get,download})
const zip=packed({'71.fb2':fb2})

test('Флибуста зарегистрирована один раз среди прямых библиотек, за торрентами',()=>{
 const {sources}=createSearch()
 assert.deepEqual(sources.filter(s=>s.id==='flibusta'),[{id:'flibusta',label:'Флибуста',downloads:true}])
 assert.equal(sources.filter(s=>s.downloads&&!s.torrent).length,12)
 assert.ok(sources.findIndex(s=>s.id==='flibusta')>sources.findLastIndex(s=>s.torrent))
})

test('Флибуста ищет названия из двух букв целыми словами, не расширяя запросы других каталогов',async()=>{
 let calls=0
 const get=async()=>{
   calls++
   return Buffer.from(feed(entry('71','Отряд'),entry('72','Яд и мёд'),entry('73','Яд')))
 }
 const p=adapter(get)
 assert.deepEqual(await p.search('Я'),[])
 assert.deepEqual(await opdsCatalog(coolConfig,{get}).search('Яд'),[])
 assert.equal(calls,0)
 assert.deepEqual((await p.search('Яд')).map(b=>b.title),['Яд','Яд и мёд'])
 assert.equal(calls,1)
})

test('Два издания с одинаковым тегом остаются отдельными файлами одной книги',async()=>{
 const xml=feed(entry(),entry('72'),entry('73').replace('>ru<','>en<'))
 assert.equal(parseFeed(xml,coolConfig).length,0)
 const p=adapter(async u=>{
   assert.equal(u.searchParams.get('searchTerm'),'Утро на берегу')
   assert.equal(u.searchParams.get('searchType'),'books')
   return Buffer.from(xml)
 })
 const books=await p.search('Утро на берегу')
 assert.deepEqual(books.map(b=>b.id),['flibusta-71','flibusta-72'])
 assert.equal(books[0].author,'Анна Иванова')
 assert.equal(books[0].readUrl,'/api/files/flibusta/71')
 assert.ok(books.every(b=>canDownload(b)&&!isTorrent(b)))
 assert.equal(rankBooks(books,'Утро на берегу')[0].versions.length,2)
 assert.equal((await p.search('Утро на берегу',undefined,'en'))[0].id,'flibusta-73')
 assert.equal((await p.search('Утро на берегу',undefined,'all')).length,3)
})

test('Только явно открытые файлы из той же карточки и с подходящим форматом',()=>{
 const xml=feed(entry())
 for(const bad of [
   xml.replace('open-access','borrow'),xml.replace('open-access','sample'),xml.replace('open-access','buy'),
   xml.replace('<title>','<rights>Доступ ограничен</rights><title>'),
   xml.replace('Утро','Фрагмент. Утро'),xml.replace('href="/b/71/fb2','href="/b/711/fb2'),
   xml.replace('href="/b/71/fb2','href="https://example.org/b/71/fb2'),
   xml.replace('fb2/opds','epub/opds'),xml.replace('fb2/opds','fb2/opds?session=1'),
   xml.replace('fb2/opds','download').replace('>fb2+zip<','>pdf<'),
   xml.replace('tag:book:','tag:author:'),xml.replace('href="/b/71"','href="/b/999"')
 ])assert.equal(parseFeed(bad,config).length,0)
 const original=xml.replace('fb2/opds','download').replace('>fb2+zip<','>pdf<').replace('application/fb2+zip','application/pdf')
 assert.equal(parseFeed(original,config)[0].book.format,'pdf')
 assert.equal(parseFeed(original.replaceAll('pdf','epub'),config)[0].book.format,'epub')
 assert.equal(parseFeed(original.replaceAll('pdf','djvu+zip'),config)[0].book.format,'djvu.zip')
})

test('От выдачи до читалки и экспорта. Перенаправление ограничено изданием',async t=>{
 const old=globalThis.DOMParser
 globalThis.DOMParser=DOMParser
 t.after(()=>{if(old)globalThis.DOMParser=old;else delete globalThis.DOMParser})
 let reads=0
 const p=adapter(async()=>Buffer.from(feed(entry())),async(url,{hosts})=>{
   reads++
   assert.equal(url,'https://flibusta.is/b/71/fb2/opds')
   assert.ok(hosts(new URL(url)))
   const cdn='https://static.flibusta.is/b.fb2/Ivanova_Utro.abcdef.71.fb2.zip'
   assert.ok(hosts(new URL(cdn)))
   for(const bad of [cdn.replace('71','72'),cdn.replace('71','771'),cdn.replace('https:','http:'),
     cdn.replace('.is/','.is.example/'),cdn.replace('static.','user@static.'),cdn+'?token=1',
     cdn.replace('fb2.zip','epub'),cdn.replace('/b.fb2/','/b.usr/'),url.replace('71','72'),
     'https://flibusta.is/user/login','https://localhost/b/71/fb2/opds'])assert.equal(hosts(new URL(bad)),false)
   return zip
 })
 await assert.rejects(p.download('71'),{code:'EXPIRED_EDITION'})
 const [book]=await p.search('Утро')
 assert.equal(reads,0)
 await assert.rejects(p.download('72'),{code:'EXPIRED_EDITION'})
 const result=await p.download('71')
 const parsed=await parseBook(new File([result.bytes],'Книга.fb2.zip'))
 assert.equal(parsed.title,book.title)
 assert.equal(parsed.chapters.length,2)
 assert.equal(parsed.format,'fb2')
 const copy=await exportFile(book,parsed.chapters,'txt').text()
 assert.match(copy,/Флибуста\r\nhttps:\/\/flibusta\.is\/b\/71/)
 assert.throws(()=>exportFile({...book,url:'https://other.example/'},parsed.chapters,'txt'))
})

test('Подмена книги страницей входа, пустой ZIP или другой тип документа отклоняются',async()=>{
 for(const bytes of [Buffer.from('<html>login</html>'),packed({}),packed({'x.exe':'no'}),packed({'x.fb2':''})]){
   const p=adapter(async()=>Buffer.from(feed(entry())),async()=>bytes)
   await p.search('Утро')
   await assert.rejects(p.download('71'))
 }
})

test('Повтор только после недоступности сервера. Пустая выдача, отмена и ограничения окончательны',async()=>{
 for(const status of [0,401,403,429,503]){
   const hits=[]
   const p=adapter(async url=>{
     hits.push(url.hostname)
     if(hits.length===1&&status)throw Object.assign(Error(),{status})
     return Buffer.from(status?feed(entry()):feed())
   })
   if([401,403,429].includes(status))await assert.rejects(p.search('Утро'))
   else assert.equal((await p.search('Утро')).length,status?1:0)
   assert.deepEqual(hits,status===503?['flibusta.is','flibusta.site']:['flibusta.is'])
 }
 const ctl=new AbortController()
 let calls=0
 const p=adapter(async()=>{calls++;ctl.abort();throw new TypeError('closed')})
 await assert.rejects(p.search('Утро',ctl.signal),{name:'AbortError'})
 assert.equal(calls,1)
})

test('Серия найдена через связь с томом. Книги из соседнего цикла исключены',async()=>{
 const series={id:'s1',title:'Северный путь',author:'Анна Иванова',volumes:[
   {id:'v1',title:'Утро на берегу',votes:15},{id:'v2',title:'Зима',votes:8}]}
 const hits=[]
 const p=adapter(async url=>{
   hits.push(url.pathname)
   if(url.pathname.endsWith('search'))return Buffer.from(feed(
     entry('71',undefined,undefined,relation('76','Другая серия')+relation()),
     entry('72',undefined,'Петров Иван',relation('77','Третий цикл'))))
   return Buffer.from(feed(entry('71',undefined,undefined,relation()),entry('80','Зима [litres]',undefined,relation()),
     entry('91','Другая книга',undefined,relation('76','Другая серия'))))
 })
 const list=await p.search(series.title,undefined,'ru',null,{context:{series}})
 assert.deepEqual(hits,['/opds/search','/opds/sequencebooks/52'])
 assert.deepEqual(list.map(b=>[b.seriesId,b.workId]),[['s1','v1'],['s1','v2']])
 const one=await p.search('Утро на берегу',undefined,'ru',null,{context:{series,volume:series.volumes[0]}})
 assert.deepEqual(one.map(b=>b.id),['flibusta-71'])
 assert.equal(hits.length,3)
})
