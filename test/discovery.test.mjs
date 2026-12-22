import test from 'node:test'
import assert from 'node:assert/strict'
import {discover,resultHints} from '../web/lib/discovery.js'
import {searchKey,coverage,meaningful,oneEdit} from '../web/lib/search-text.js'
import {rankBooks,canDownload} from '../web/lib/rank.js'
import {seriesForQuery,volumeIndex} from '../web/lib/series.js'
import {offlineSeries} from '../web/data/series.js'
import {releaseBooks,trackerResults,rutorProvider} from '../server/rutor.mjs'
import {createSearch} from '../server/search.mjs'
import {catalogWork,formatSeries} from '../server/series.mjs'
import {correctedTitle,titleSuggestion} from '../server/suggest.mjs'
import bencode from 'bencode'
import {sha1} from '../server/torrent-file.mjs'

const world=offlineSeries.find(s=>s.id==='fl-55252')
const name='S.T.A.L.K.E.R.'
const row={title:'проект «'+name+'»',id:'12',source:'rutor',language:'ru',author:'Авторские серии',
 hash:'a'.repeat(40),url:'https://example.org',collection:true,seeders:3}
const names=[
 '01. Хемуль - Мельник (Орехов) Василий/1. Зона поражения.fb2',
 '01. Хемуль - Мельник (Орехов) Василий/2. Линия огня.fb2',
 '01. Хемуль - Мельник (Орехов) Василий/3. Сектор обстрела.fb2',
 'S.T.A.L.K.E.R/Алексей Калугин. Дом на болоте.fb2',
 'S.T.A.L.K.E.R/Виктор Садов — Зона поражения.fb2',
 '02. Дезертир - Пронин Игорь/1. Дезертир.fb2',
 'Дезертир (отрывок).fb2','preview.epub','фильм.mp4','archive.zip'
]
const manifest={multi:true,books:names.map((name,index)=>({name,index,size:1250}))}
const release=q=>{
 const scope=discover(q)
 return releaseBooks(row,manifest,scope.term,[],scope)
}
test('series in Cyrillic, Latin, dotted, misspelled, inflected and wrong keyboard layout',()=>{
 for(const q of ['Сталкер','сталкера','книги про сталкеров','книги про зону отчуждения','stalker',name,'Стлакер','cnfkrth','С Т А Л К Е Р','s.t.a.l.k.e.r','сталкир']){
   const plan=discover(q)
   assert.equal(plan.series?.title,name,q)
   assert.equal(plan.focus,undefined,q)
   assert.equal(plan.volume,undefined,q)
   assert.equal(plan.term,'Сталкер',q)
 }
 assert.equal(searchKey('S.T.A.L.K.E.R.: Хемуль'),'stalker хемуль')
 assert.equal(discover('stalker','en').term,'stalker')
 assert.equal(discover('сталкер','de').series,undefined)
 assert.deepEqual(discover(' ').hints,[])
 assert.deepEqual(discover('п').hints,[])
 assert.ok(discover('стал').hints.some(h=>h.title===name))
})
test('intent uses title, author, order and theme. Unrelated and numeric parts stay intact',()=>{
 for(const [raw,target] of [
   ['парси джексон','Перси Джексон'],['Гари Потер','Гарри Поттер'],['ведмак','Ведьмак'],
   ['книги про Хогвартс','Гарри Поттер'],['метро2033','Метро 2033'],
   ['Пушкин капитанская','Капитанская дочка'],['дочка пушкин','Капитанская дочка'],
   ['зона поражен','Зона поражения'],['война мир','Война и мир'],['книга джунглей','книга джунглей'],
   ['Война Толстой','Война и мир'],['Пушкни','Пушкин']
 ])assert.equal(discover(raw).term,target,raw)
 const second=discover('гарри поттер 2')
 assert.ok(second.volume.title.toLowerCase().includes('тайная комната'))
 for(const term of ['Метро 2036','1984','неизвестный автор 34651','9785353083082']){
   assert.equal(discover(term).term,term)
   assert.equal(discover(term).volume,undefined)
 }
 assert.equal(oneEdit('2033','2034'),false)
 assert.equal(coverage(meaningful('метро 2033'),['метро','2034']),0)
})
test('live suggestions can use previously unseen work names and an author in either order',()=>{
 const books=[{title:'Незнакомый остров',author:'Алёна Иванова'},{title:'Незнакомый человек',author:'Вера Носова'}]
 for(const q of ['остр иванова','иванова остр','иванова осторв']){
   assert.deepEqual(resultHints(q,books).map(o=>o.title),[books[0].title])
 }
 assert.deepEqual(resultHints('',books),[])
 assert.equal(titleSuggestion('Осторв',[{title:'Остров'}]),'Остров')
 assert.equal(titleSuggestion('Кошка',[{title:'Кочка'},{title:'Крошка'}]),undefined)
})
test('catalogue-only matching corrects one word or a title fragment and credit',async()=>{
 const data={Ост:[{title:'Остров'}],Бородин:[{title:'Южные моря',author:'Игорь Бородин'}]}
 const lookup=async t=>({ok:true,books:data[t]||[]})
 assert.equal(await correctedTitle('Осторв','ru',async t=>({ok:true,books:t==='Осто'?[{title:'Остров'}]:[]})),'Остров')
 assert.equal(await correctedTitle('Бородин моря','ru',lookup),'Южные моря')
 assert.equal(await correctedTitle('Осторв','de',lookup),undefined)
})
test('shared universe retains nested novels, publication dates and actual authors, not chapters',()=>{
 const author=(name,id)=>({name,id})
 const b=(work_id,work_name,work_type_name,deep,work_year,opts={})=>({
   work_id,work_name,work_type_name,deep,work_year,authors:[author('Писатель '+work_id,work_id)],work_published:1,...opts})
 const group=catalogWork(b(55,'Выдуманный цикл','cycle',0,2000,{authors:[author('Межавторский цикл',10)],children:[
   b(22,'Север','cycle',1,2001),b(21,'Путь','novel',2,2001),b(23,'Глава','shortstory',3,2001),
   b(24,'Берег','novel',1,1998),b(21,'Повтор','novel',2,2005),b(20,'Не вышло','novel',1,2040,{work_preparing:1})
 ]}),55)
 const series=formatSeries(group)
 assert.deepEqual(series.volumes.map(v=>[v.title,v.cycle]),[['Берег',undefined],['Путь','Север']])
 assert.equal(series.timeline,undefined)
 assert.equal(volumeIndex(series,{title:'Путь',author:'Писатель 21'}),1)
 assert.equal(volumeIndex(series,{title:'Путь',author:'Случайный человек'}),-1)
 assert.equal(seriesForQuery(series,'Выдуманный цикл').index,-1)
 assert.ok(world.volumes.length>300&&world.shared)
})
test('collection name is inherited safely and suggestions do not synthesize download URLs',()=>{
 const list=release('Сталкера')
 assert.equal(list.length,6)
 assert.ok(list.every(b=>canDownload(b)&&b.seriesId===world.id))
 const book=list.find(b=>b.author==='Василий Мельник'&&b.title==='Зона поражения')
 assert.equal(book.cycle,'Хемуль')
 assert.equal(book.readUrl,'/api/files/rutor/12/0-'+row.hash)
 assert.equal(book.year,2007)
 assert.ok(volumeIndex(world,book)>=0)
 assert.equal(list.find(b=>b.author==='Виктор Садов').workId,undefined)
 assert.deepEqual(release('сталкер хемуль').map(b=>b.title),['Зона поражения','Линия огня','Сектор обстрела'])
 assert.deepEqual(release('сталкер Орехов').map(b=>b.title),['Зона поражения','Линия огня','Сектор обстрела'])
 assert.equal(release('сталкер зона поражен')[0].title,'Зона поражения')
 assert.equal(release('Сталкер внезапное несовпадение').length,0)
 assert.equal(releaseBooks({...row,title:'Собрание сочинений'},manifest,'Сталкер',[],discover('Сталкер')).length,0)
 assert.ok(discover('сталкер').hints.every(h=>!h.readUrl))
})
test('series matching prefers catalogued works and never merges credits just by similar punctuation',()=>{
 const list=release('сталкер')
 const other={id:'other',author:'Иван Второй',title:'Сталкер',language:'ru',source:'wiki'}
 const ranked=rankBooks([other,...list],'сталкер','ru','match',false,new Set(),discover('сталкер'))
 assert.equal(ranked[0].b.title,'Дом на болоте')
 assert.equal(ranked.filter(g=>g.b.title==='Зона поражения').length,2)
 assert.equal(ranked.at(-1).b.id,'other')
})
test('verified multi-book release retains >12 results, reuses metadata and keeps scoped filters separate',async()=>{
 const paths=[...names.slice(0,4),...Array.from({length:42},(_,i)=>'Писатель - Повесть номер '+(i+1)+'.fb2')]
 const info={name:'Сборник',files:paths.map(f=>({path:f.split('/'),length:12})),
   'piece length':16384,pieces:sha1(Buffer.alloc(paths.length*12))}
 const hash=sha1(bencode.encode(info)).toString('hex')
 const raw=Buffer.from(bencode.encode({info,announce:'https://tracker.example/announce'}))
 const page=`<title>rutor.info :: Поиск</title><tr class="gai"><td><a href="//d.rutor.info/download/12">текст</a>
  <a href="magnet:?xt=urn:btih:${hash}&amp;dn=x"></a><a href="/torrent/12/novels">Авторские серии - проект «S.T.A.L.K.E.R» (2007-2026) FB2</a></td>
  <td><span class="green">&nbsp;3</span></td></tr>`
 assert.equal(trackerResults(page,'S.T.A.L.K.E.R.').length,1)
 const calls=[]
 const tracker=rutorProvider({request:async url=>{
   calls.push(url)
   return url.endsWith('/download/12')?raw:Buffer.from(page)
 }})
 const engine=createSearch([tracker])
 const [first]=await engine.run('стлакер')
 assert.equal(first.corrected,'Сталкер')
 assert.equal(first.books.length,46)
 const [second]=await engine.run('сталкер хемуль')
 assert.equal(second.books.length,3)
 assert.equal((await engine.run('stalker'))[0].books.length,46)
 assert.equal(calls.length,2)
 assert.ok(calls[0].endsWith('S.T.A.L.K.E.R.'))
 assert.ok(calls[1].endsWith('/download/12'))
 const literal=[]
 const service=createSearch([{id:'local',async search(q){literal.push(q);return []}}])
 await service.run('стлакер')
 await service.run('стлакер',undefined,'ru',undefined,{literal:true})
 assert.deepEqual(literal,['Сталкер','стлакер'])
})
