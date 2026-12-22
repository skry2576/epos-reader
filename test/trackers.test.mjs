import test from 'node:test'
import assert from 'node:assert/strict'
import bencode from 'bencode'
import {sha1} from '../server/torrent-file.mjs'
import {trackerResults,relatedAuthor,rutorProvider,releaseBooks} from '../server/rutor.mjs'
import {verifyTorrent,releaseTitle} from '../server/tracked-books.mjs'
import {archiveChoice} from '../server/ia-torrents.mjs'
import {academicRows} from '../server/academic.mjs'
import {authorRows,authorMagnet} from '../server/booktracker.mjs'
import {createSearch,providers} from '../server/search.mjs'
import {titleSuggestion} from '../server/suggest.mjs'

const author='Анна Иванова',title='Утро на берегу'
const work={author,title,id:'work',url:'https://example.org/book',popularity:12}
const files=['А. Пушкин - Сказка.fb2','2. Анна Иванова - Утро на берегу (1980).fb2',
  'Автор - Все рассказы (отрывок).epub','3. Вечер в городе.txt','cover.png']
const info={name:'Сборник',files:files.map(f=>({path:['Проза',f],length:10})),
 'piece length':16384,pieces:sha1(Buffer.alloc(50))}
const raw=Buffer.from(bencode.encode({info,announce:'https://tracker.example/announce'}))
const hash=sha1(bencode.encode(info)).toString('hex')
const page='<title>rutor.info :: Поиск</title>'
const row=(name,seeds=4)=>`<tr class="gai"><td>
<a href="//d.rutor.info/download/12">скачать</a><a href="magnet:?xt=urn:btih:${hash}&amp;dn=x"></a>
<a href="/torrent/12/book">${name}</a></td><td><span class="green">&nbsp;${seeds}</span></td></tr>`
const collection=row(author+' - Собрание сочинений (2002-2018) [FB2, EPUB]')
test('an author lookup checks their collected works before anthologies or individual releases',()=>{
 const mixed=row(author+', Мария Иванова - Антология (2019) [FB2]',50)
 const single=row(author+' - Новая книга (2020) [EPUB]',40)
 const hits=trackerResults(page+mixed+single+collection,author)
 assert.equal(hits.length,3)
 assert.equal(hits[0].title,'Собрание сочинений')
})
test('a missing volume in the named series can be found in its author collection',async()=>{
 const volume={id:'fl-22',title}
 const series={id:'fl-20',title:'Южный ветер',author,volumes:[{id:'fl-21',title:'Другой роман'},volume]}
 const first={name:'Романы',files:['Другой роман.fb2','Заметки.fb2'].map(f=>({path:[f],length:10})),
   'piece length':16384,pieces:sha1(Buffer.alloc(20))}
 const firstHash=sha1(bencode.encode(first)).toString('hex')
 const label=row('Серия книг - Южный ветер (2005) [FB2]').replace(hash,firstHash).replaceAll('/12','/15')
 const terms=[]
 const tracker=rutorProvider({request:async url=>{
   if(url.endsWith('/download/15'))return Buffer.from(bencode.encode({info:first,announce:'https://tracker.example/announce'}))
   if(url.endsWith('/download/12'))return raw
   const term=decodeURIComponent(url.split('/').at(-1))
   terms.push(term)
   return Buffer.from(page+(term===series.title?label:term===author?collection:''))
 }})
 const files=await tracker.search(title,AbortSignal.timeout(2000),'ru',async()=>[],{context:{series,volume}})
 assert.deepEqual(terms,[title,series.title,author])
 assert.deepEqual(files.map(b=>b.workId),[volume.id])
})
test('built-in trackers start first and a failed tracker does not block library fallback',async()=>{
 assert.deepEqual(providers.filter(p=>p.torrent).map(p=>p.id),['rutor','booktracker','nnm','ddgroup','iatorrent','academic'])
 const order=[]
 const search=createSearch([
  {id:'direct',label:'Library',async search(){order.push('direct');return [work]}},
  {id:'bt',label:'Tracker',torrent:true,async search(){order.push('tracker');return [work]}},
  {id:'dead',label:'Dead',torrent:true,async search(){order.push('failed');throw Error('timeout')}}
 ])
 const result=await search.run(title)
 assert.deepEqual(order,['tracker','failed','direct'])
 assert.equal(result[0].books[0].torrent,true)
 assert.equal(result[1].ok,false)
 assert.equal(result[2].books[0].title,title)
})
test('a slow tracker lets a second source stream, a later tracker result is retained',async()=>{
 const gate=Promise.withResolvers()
 const packets=[]
 const search=createSearch([
  {id:'t',label:'Torrent',torrent:true,async search(){await gate.promise;return [work]}},
  {id:'d',label:'Direct',async search(){return [work]}}
 ])
 await search.run(title,p=>{packets.push(p);if(p.id==='d')gate.resolve()})
 assert.deepEqual(packets.map(p=>p.id),['d','t'])
 assert.ok(packets[1].books[0].torrent)
})
test('one typo can be corrected, but not a changed series number or an ambiguous author',()=>{
 assert.equal(titleSuggestion('Утра на берегу',[work]),title)
 assert.equal(titleSuggestion('Утро на берегу 2',[{...work,title:title+' 3'}]),undefined)
 assert.equal(titleSuggestion('Утро на берегу',[work]),undefined)
 assert.equal(relatedAuthor(title,[work]),author)
 assert.equal(relatedAuthor(title,[work,{...work,author:'Сергей Ильин'}]),undefined)
 assert.equal(relatedAuthor(author,[work]),undefined)
})
test('tracker skips audio, foreign editions, empty swarms, fake metadata and previews',()=>{
 const base=author+' - Утро на берегу (1980)'
 const text=page+row(base+' [FB2]',0)+row(base+' [Аудиокнига, MP3]')+row(base+' [ENG, EPUB]')+row(base+' (фрагмент) [PDF]')+collection
 assert.deepEqual(trackerResults(text,title),[])
 const hits=trackerResults(text,author)
 assert.equal(hits.length,1)
 assert.equal(hits[0].hash,hash)
 assert.equal(hits[0].collection,true)
 assert.throws(()=>trackerResults('gateway timeout',title))
 assert.equal(releaseTitle('Роман [EXE, EPUB]'),undefined)
 assert.throws(()=>verifyTorrent(raw,'0'.repeat(40)))
 assert.throws(()=>verifyTorrent(bencode.encode({info:{...info,private:1}}),hash))
})
test('a title in an author collection is found from metadata and requests no book or peer on search',async()=>{
 const urls=[]
 const tracker=rutorProvider({request:async url=>{
   urls.push(decodeURIComponent(url))
   if(url.endsWith('/download/12'))return raw
   return Buffer.from(page+(decodeURIComponent(url).endsWith(author)?collection:''))
 }})
 const catalogue={id:'fantlab',label:'Каталог',async search(q){
   return q===title||q==='берегу'?[work]:[]
 }}
 const engine=createSearch([tracker,catalogue])
 const records=await engine.run('Утра на берегу')
 const hit=records.find(p=>p.id==='rutor')
 assert.equal(hit.corrected,title)
 assert.equal(hit.books.length,1)
 const [book]=hit.books
 assert.equal(book.title,title)
 assert.equal(book.author,author)
 assert.equal(book.year,'1980')
 assert.equal(book.format,'fb2')
 assert.equal(book.seeders,4)
 assert.equal(book.readUrl,'/api/files/rutor/12/1-'+hash)
 assert.deepEqual(urls.map(s=>s.split('/').at(-1)),[title,author,'12'])
 await assert.rejects(tracker.download('12/1-'+hash,AbortSignal.timeout(1000),false),/локальным/)
 await assert.rejects(tracker.download('12/3-'+hash,AbortSignal.timeout(1000),true),/обновите/)
 assert.deepEqual(await tracker.search(title,undefined,'en'),[])
 const all=releaseBooks(trackerResults(page+collection,author)[0],verifyTorrent(raw,hash),author)
 assert.ok(!all.some(b=>b.title.includes('отрывок')))
 assert.equal(all.find(b=>b.title==='Вечер в городе').year,undefined)
})
test('public author forum binds a magnet to the chosen topic and ignores unrelated trackers',()=>{
 const page='<title>Книги (Авторские раздачи)</title><tr><td><a href="./viewtopic.php?t=508" class="torTopic"><b>Иванова Анна - Утро на берегу (1980) [FB2]</b></a></td><td class="seedmed"><b>7</b></td></tr>'
 const [entry]=authorRows(page)
 assert.equal(entry.topic,'508')
 assert.equal(entry.title,title)
 assert.equal(entry.seeders,7)
 const endpoint='https://bt.booktracker.org/ann?magnet'
 const anchor=`<a href="magnet:?xt=urn:btih:${hash}&amp;tr=http://127.0.0.1/&amp;tr=${encodeURIComponent(endpoint)}" class="magnet-link" data-topic_id="508">`
 assert.deepEqual(authorMagnet(anchor,'508'),{hash,trackers:[endpoint]})
 assert.throws(()=>authorMagnet(anchor,'509'))
})
test('Academic Torrents skips non-book datasets, too large or inconsistent items',()=>{
 const entry=`<item><title>Пример (EPUB)</title><size>1100</size><link>https://academictorrents.com/details/${hash}</link><infohash>${hash}</infohash><category>Paper</category></item>`
 const rows=academicRows(entry+entry.replace('1100','210000000')+entry.replace('Paper','Dataset')+entry.replace('/details/','/other/'))
 assert.equal(rows.length,1)
 assert.equal(rows[0].language,'ru')
 assert.equal(rows[0].title,'Пример')
})
test('Internet Archive refuses restricted, loan-only, missing or ambiguous torrent editions',()=>{
 const metadata={identifier:'edition',creator:author,title,language:'rus',mediatype:'texts',licenseurl:'https://creativecommons.org/publicdomain/zero/1.0/'}
 const ebook={name:'example.epub',source:'original',size:'24715',sha1:hash}
 const torrent={name:'edition_archive.torrent',format:'Archive BitTorrent',size:'500',sha1:hash}
 const data={metadata,files:[ebook,torrent]}
 const choose=extra=>archiveChoice({...data,...extra},'edition','ru')
 assert.equal(choose({}).book.format,'epub')
 for(const extra of [{files:[ebook]},{files:[torrent,{...ebook,private:true}]},
   {files:[...data.files,{...ebook,name:'v2.epub'}]},{is_lendable:1},{lendingInfo:{is_printdisabled:true}},
   {metadata:{...metadata,collection:'inlibrary'}},{metadata:{...metadata,language:'eng'}},
   {metadata:{...metadata,licenseurl:null}},{metadata:{...metadata,'access-restricted-item':true}}])
  assert.equal(choose(extra),undefined)
})

test('common words must be distinct and the best-known exact title can disambiguate an author',()=>{
 const name='Утро и мир'
 const matches=trackerResults(page+row('Позднее утро - Мировая политика (2023) [PDF]')+row('Пётр Петров - Утро и мир (2024) [EPUB]'),name)
 assert.deepEqual(matches.map(row=>row.title),[name])
 assert.equal(relatedAuthor(name,[{title:name,author:'А. Второй',popularity:95},
   {title:name,author:'А. Первый',popularity:2065}]),'А. Первый')
 assert.equal(relatedAuthor(name,[{title:name,author:'А. Второй',popularity:521},
   {title:name,author:'А. Первый',popularity:660}]),undefined)
 assert.equal(releaseTitle('Автор - Город 2045 (2011) [FB2]').year,'2011')
})

test('abandoning an unfinished query cancels the tracker and never sends it to other libraries',async()=>{
 let stopped=false,fallback=0
 const engine=createSearch([{
   id:'catalog',label:'torrent',torrent:true,
   search(q,signal){return new Promise((_,reject)=>signal.addEventListener('abort',()=>{stopped=true;reject(signal.reason)}))}
 },{id:'direct',label:'library',async search(){fallback++;return []}}])
 const ctrl=new AbortController()
 const running=engine.run(title,()=>assert.fail('no cancelled packets'),'ru',ctrl.signal)
 ctrl.abort()
 await running
 assert.ok(stopped)
 assert.equal(fallback,0)
})
test('an active tab can finish a shared request after another reader has closed search',async()=>{
 let count=0
 const gate=Promise.withResolvers()
 const engine=createSearch([{id:'catalog',label:'tracker',torrent:true,
   async search(q,signal){count++;await gate.promise;signal.throwIfAborted();return [work]}}])
 const first=new AbortController()
 const leaving=engine.run(title,()=>assert.fail('cancelled'),'ru',first.signal)
 const active=engine.run(title)
 first.abort()
 gate.resolve()
 const [,result]=await Promise.all([leaving,active])
 assert.equal(count,1)
 assert.equal(result[0].books[0].title,title)
})

test('Latin filenames regain the matching Russian title and author without guessing unrelated names',()=>{
 const records={books:[{name:'Ivanova_Utro_na_beregu.198456.fb2',index:0,size:510},
   {name:'Ivanova_Unrelated.199549.fb2',index:1,size:512}]}
 const release=trackerResults(page+collection,author)[0]
 const result=releaseBooks(release,records,title,[work])
 assert.equal(result.length,1)
 assert.equal(result[0].title,title)
 assert.equal(result[0].author,author)
 assert.equal(result[0].format,'fb2')
})
