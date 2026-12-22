import test from 'node:test'
import assert from 'node:assert/strict'
import {createSearch} from '../server/search.mjs'
import {catalogWork,formatSeries} from '../server/series.mjs'
import {providers} from '../server/russian.mjs'
import {topicCandidates,topicHints,topicPhrase} from '../server/topic-hints.mjs'
import {releaseBooks} from '../server/rutor.mjs'
import {inSeries,seriesQuestion,seriesContext,volumeQuery} from '../web/lib/series-query.js'
import {rankBooks,inSelectedSeries} from '../web/lib/rank.js'
import {discover} from '../web/lib/discovery.js'
import {offlineSeries} from '../web/data/series.js'
import {searchKey} from '../web/lib/search-text.js'

const writer={name:'Вера Лебедева',id:401}
const other={name:'Александр Климов',id:402}
const one=(work_id,work_name,extra={})=>({work_id,work_name,work_type_name:'novel',work_published:1,
  authors:[writer],deep:1,work_year:2000+work_id%10,...extra})
const group=one(880,'Сумеречные маяки',{work_type_name:'cycle',work_name_orig:'Dusk Beacons',
  work_name_alts:['Маяки в сумерках'],children:[
    one(881,'Огни на скалах'),one(882,'Хрупкий берег',{work_name_alt:'Ломаный берег; Каменные волны'}),
    one(883,'Вечерний рейс'),one(884,'Вечерний звон')
  ]})
const shared=one(890,'Архипелаг 2050',{work_type_name:'cycle',authors:[{name:'Межавторский цикл',id:40}],children:[
 one(891,'Штормовые острова',{work_type_name:'cycle'}),one(892,'Причал',{deep:2}),
 one(893,'Гавань',{deep:2}),one(894,'Чужие звёзды',{authors:[other]})
]})
const make=row=>formatSeries(catalogWork(row,row.work_id))
const series=make(group),universe=make(shared)
const seed=row=>({work_id:row.work_id,rusname:row.work_name,name:row.work_name_orig||'',
 altname:row.work_name_alts?.join('; ')||'',name_eng:row.work_type_name,markcount:202,all_autor_rusname:row.authors[0].name})
const engine=(t,{groups=[group,shared],pages=[]}={})=>{
 const calls=[],scopes=[]
 t.mock.method(globalThis,'fetch',async(url,{signal})=>{
   signal.throwIfAborted()
   const u=new URL(url)
   if(u.hostname==='ru.wikipedia.org'){
     calls.push('topics')
     return Response.json({query:{search:pages}})
   }
   if(u.pathname==='/search-works'){
     const q=searchKey(u.searchParams.get('q'))
     calls.push(q)
     return Response.json(groups.filter(g=>[g.work_name,g.work_name_orig,...(g.work_name_alts||[])]
       .some(name=>name&&searchKey(name).includes(q))).map(seed))
   }
   const row=groups.find(g=>u.pathname==='/work/'+g.work_id+'/extended')
   if(row){calls.push(row.work_id);return Response.json(row)}
   throw Error('Unexpected catalogue request')
 })
 const receiver={id:'instrument',label:'Probe',scoped:true,torrent:true,async search(q,signal,lang,related,meta){
   scopes.push({q,plan:meta.context})
   return []
 }}
 return {app:createSearch([receiver,providers[0]]),calls,scopes}
}

test('unseen series and authors resolve from catalogue metadata on the first query',async t=>{
 const {app,calls,scopes}=engine(t)
 assert.equal(offlineSeries.some(s=>s.id===series.id),false)
 assert.equal(discover('Сумеречные маяки 2').series,undefined)
 const [picked,packets]=await Promise.all([app.series('Сумеречные маяки 2'),app.run('Сумеречные маяки 2')])
 assert.deepEqual(picked,series)
 assert.equal(scopes[0].q,'Хрупкий берег')
 assert.equal(scopes[0].plan.volume.id,'fl-882')
 assert.equal(packets[0].corrected,'Хрупкий берег')
 assert.equal(packets[0].context.volumeId,'fl-882')
 assert.equal(calls.filter(v=>v==='сумеречные маяки').length,1)
 assert.equal(calls.filter(v=>v===880).length,1)
 assert.ok(packets.every(p=>!p.books.length))
 for(const q of ['Сумеречные маяки том 2','Сумеречные маяки 2-я книга','вторая книга серии Сумеречные маяки',
   'Сумеречные маяки хруп','Сумеречные маяки берег','Маяки в сумерках 2','Dusk Beacons 2',
   'Сумеречные маяик 2','Лебедева Сумеречные маяки 2']){
   const [answer]=await app.run(q)
   assert.equal(answer.corrected,'Хрупкий берег',q)
   assert.deepEqual(scopes.at(-1).plan.volume.aliases,['Ломаный берег','Каменные волны'])
 }
 assert.equal(calls.filter(v=>v===880).length,1)
})

test('shared universes preserve a year, match authors and subcycles in either order and never guess an ordinal',async t=>{
 const {app,scopes}=engine(t)
 for(const q of ['Архипелаг 2050 Лебедева','Лебедева Архипелаг 2050','Архипелаг 2050 штормовые']){
   const [data]=await app.run(q)
   assert.equal(data.context.seriesId,universe.id,q)
   assert.equal(data.context.focus,searchKey(q).replace('архипелаг 2050','').trim())
   assert.deepEqual(scopes.at(-1).plan.hints.map(h=>h.title),['Причал','Гавань'])
 }
 assert.equal(seriesContext('Архипелаг 2050 2',universe),undefined)
 assert.equal(seriesContext('Архипелаг 2051',universe),undefined)
 assert.equal(seriesContext('Архипелаг 2050 постороннее',universe),undefined)
 assert.equal(seriesContext('Архипелаг 2050 причл',universe)?.term,'Причал')
})

test('unknown numbers, ambiguous titles, language restrictions and literal mode preserve the query',async t=>{
 const duplicate={...group,work_id:820,authors:[other]}
 const {app,scopes}=engine(t,{groups:[group,duplicate]})
 for(const [q,lang,options] of [
   ['Сумеречные маяки 2','ru'],['Сумеречные маяки 99','ru'],['Сумеречные маяки 2036','ru'],
   ['Сумеречные маяки 2','de'],['Сумеречные маяки 2','ru',{literal:true}],['9785432101234','ru']
 ]){
   const [packet]=await app.run(q,undefined,lang,undefined,options)
   assert.equal(packet.corrected,undefined,q)
   assert.equal(packet.context,undefined,q)
   assert.equal(packet.books.length,0)
 }
 assert.ok(scopes.every(s=>!s.plan))
 assert.equal(inSeries(seriesQuestion('Сумеречные маяки 9'),series),undefined)
 assert.equal(inSeries(seriesQuestion('Сумеречные маяки 2002'),series),undefined)
})

test('a cycle of cycles uses novels of the original writer, never chapters or outside continuations',()=>{
 const nested=make({...group,children:[
   one(51,'До начала',{work_type_name:'cycle',authors:[other]}),
   one(52,'Посторонний',{deep:2,authors:[other]}),
   one(53,'Утро',{work_type_name:'epic'}),one(54,'Отлив',{deep:2}),one(55,'Глава',{deep:3}),
   one(56,'Вечер',{work_type_name:'cycle'}),one(57,'Прилив',{deep:2}),one(58,'Будущее',{deep:2,work_published:0})
 ]})
 assert.deepEqual(nested.volumes.map(v=>v.title),['Отлив','Прилив'])
 assert.equal(seriesContext('Сумеречные маяки 2',nested)?.term,'Прилив')
})

test('an author collection exposes only selected works from the requested series',()=>{
 const row={id:'11',source:'rutor',author:writer.name,title:'Собрание сочинений',collection:true,language:'ru',url:'https://example.org/',hash:'b'.repeat(40)}
 const names=['01. Огни на скалах.fb2','02. Ломаный берег [= Каменные волны] (пер. Тест).fb2','Вечерний рейс.epub','Другая серия.fb2','Александр Климов - Хрупкий берег.fb2']
 const torrent={multi:true,books:names.map((name,index)=>({name,index,size:2316}))}
 const all=seriesContext(group.work_name,series)
 const list=releaseBooks(row,torrent,all.term,[],all)
 assert.deepEqual(list.map(b=>b.title).sort(),['Огни на скалах','Хрупкий берег','Вечерний рейс'].sort())
 assert.ok(list.every(b=>b.seriesId===series.id&&b.workId))
 const target=seriesContext('Сумеречные маяки 2',series)
 const selected=releaseBooks(row,torrent,target.term,[],target)
 assert.deepEqual(selected.map(b=>b.title),['Хрупкий берег'])
 assert.equal(selected[0].workId,'fl-882')
 assert.equal(selected[0].author,writer.name)
 assert.match(selected[0].readUrl,/\/11\/1-/)
 const noise={id:'noise',title:group.work_name,author:other.name,source:'wiki',language:'ru'}
 const ranked=rankBooks([noise,...list],all.term,'ru','match',false,new Set(),all)
 assert.notEqual(ranked[0].b.id,'noise')
 assert.ok(ranked.filter(g=>inSelectedSeries(g,all)).every(g=>g.b.id!=='noise'))
})

test('a full cycle is shown in reading order with gaps, unless the reader asks for popularity',()=>{
 const plan=seriesContext(group.work_name,series)
 const source=series.volumes.map((v,i)=>({...v,author:writer.name,language:'ru',popularity:100+i,source:'wiki'}))
 const files=[source[3],source[0],source[2]]
 const order=sort=>rankBooks(files,plan.term,'ru',sort,false,new Set(),plan).map(g=>g.b.id)
 assert.deepEqual(order('match'),['fl-881','fl-883','fl-884'])
 assert.deepEqual(order('popular'),['fl-884','fl-883','fl-881'])
})

test('an edition without ratings inherits the catalogue readership of its volume',()=>{
 const bookData=make({...group,children:group.children.map((v,i)=>({...v,val_voters:[32,419,61,14][i]}))})
 const plan=seriesContext(group.work_name,bookData)
 const files=bookData.volumes.map(({title},i)=>({id:'edition'+i,title,author:writer.name,language:'ru',source:'wiki'}))
 const ranked=rankBooks(files,plan.term,'ru','popular',false,new Set(),plan)
 assert.deepEqual(ranked.map(g=>g.b.id),['edition1','edition2','edition0','edition3'])
 assert.equal(ranked[0].votes,419)
})

test('a mixed release named after one series must not assign that name to the whole bibliography',()=>{
 const row={id:'11',source:'rutor',author:'Серия книг',title:'«Сумеречные маяки»',collection:true,language:'ru',url:'https://example.org',hash:'c'.repeat(40)}
 const names=['Лебедева. Вне цикла.fb2','Лебедева. Сумеречные маяки. Вечерний рейс.fb2',
   'Лебедева. Хрупкий берег.fb2','Климов. Хрупкий берег.fb2','Хрупкий берег (пер. Тест).epub',
   'Сумеречные маяки/Огни на скалах - 2022.fb2','Лебедева. Сумеречные маяки 1-3 (сборник).fb2',
   'Лебедева. Сумеречные маяки 4. Вечерний звон.fb2']
 const torrent={multi:true,books:names.map((name,index)=>({name,index,size:1409}))}
 const plan=seriesContext(group.work_name,series)
 const list=releaseBooks(row,torrent,plan.term,[],plan)
 assert.equal(list.length,5)
 assert.deepEqual([...new Set(list.map(b=>b.workId))].sort(),series.volumes.map(v=>v.id))
 assert.ok(list.every(b=>b.author===writer.name))
 const ranked=rankBooks(list,plan.term,'ru','match',false,new Set(),plan)
 assert.equal(ranked.length,4)
 const book=seriesContext(group.work_name+' 2',series)
 assert.equal(ranked.filter(g=>inSelectedSeries(g,book)).length,1)
})

test('cached catalogue applies the same selector after restarting without the network',async t=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
 const joined=make({...group,work_id:1600,work_name:'Полнолуние',work_name_alts:[],work_name_orig:'',
   children:[one(1601,'Затмение'),one(1602,'Полнолуние')]})
 const store=new Map([['epos.series.v1',JSON.stringify([series,universe,joined])]])
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}})
 t.after(()=>{if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage})
 const {cachedContext,knownHints}=await import('../web/views/series.js?context')
 assert.equal(cachedContext('Сумеречные маяки','ru').series.id,series.id)
 assert.equal(cachedContext('Dusk Beacons','ru').series.id,series.id)
 assert.equal(cachedContext('Полнолуние','ru').series.id,joined.id)
 assert.equal(cachedContext('Полнолуние','ru').volume,undefined)
 assert.equal(volumeQuery(joined,joined.volumes[0]),'Затмение')
 assert.equal(cachedContext(volumeQuery(joined,joined.volumes[1]),'ru').volume.id,'fl-1602')
 assert.equal(cachedContext('Сумеречные маяки 2','ru').term,'Хрупкий берег')
 assert.equal(cachedContext('Архипелаг 2050 Лебедева','all').focus,'лебедева')
 assert.equal(cachedContext('Архипелаг 2050 Лебедева','en'),undefined)
 assert.equal(cachedContext('Сумеречные маяки 42','ru'),undefined)
 assert.equal(cachedContext('','ru'),undefined)
 assert.deepEqual(knownHints('','ru'),[])
 assert.equal(knownHints('сумереч','ru')[0].title,series.title)
 assert.equal(knownHints('хруп','ru')[0].title,'Хрупкий берег')
 assert.equal(knownHints('Лебедева хруп','ru')[0].title,'Хрупкий берег')
 assert.equal(knownHints('хруп Лебедева','ru')[0].title,'Хрупкий берег')
})

test('a topical description needs both supporting text and a matching bibliographic record',async t=>{
 const raw='найди книги про остров стеклянных птиц'
 const text=topicPhrase(raw,'ru')
 assert.equal(text,'остров стеклянных птиц')
 assert.equal(topicPhrase(raw,'en'),undefined)
 assert.equal(topicPhrase('Сумеречные маяки 3','ru'),undefined)
 const pages=[
   {title:'Сумеречные маяки (цикл)',snippet:'Вторая книга — путь на остров стеклянных птиц.'},
   {title:'Список персонажей «Сумеречных маяков»',snippet:'Остров стеклянных птиц'},
   {title:'Птицы (фильм)',snippet:'В фильме есть остров стеклянных птиц'},
   {title:'Ледяной остров (роман)',snippet:'Роман про остров. Других совпадений нет.'},
   {title:'Несуществующий роман (роман)',snippet:'Остров стеклянных птиц'}
 ]
 const options=topicCandidates(text,pages)
 assert.deepEqual(options.map(o=>o.title),['Сумеречные маяки','Несуществующий роман'])
 const {app,calls}=engine(t,{pages})
 const packets=await app.run(raw)
 const hints=packets.flatMap(p=>p.hints||[])
 assert.deepEqual(hints,[{title:group.work_name,query:group.work_name,subtitle:'Серия по теме'}])
 assert.ok(!JSON.stringify(packets).includes('Вторая книга'))
 assert.ok(packets.every(p=>!p.books.length&&p.corrected!==group.work_name))
 await app.run(raw,undefined,'ru',undefined,{literal:true})
 assert.equal(calls.filter(v=>v==='topics').length,1)
 assert.deepEqual(await topicHints(text,new AbortController().signal,async()=>[],async()=>pages),[])
})

test('a confirmed series name in a characters page is a hint, never a title fabricated from a phrase',async()=>{
 const text='сумеречные огни на скалах'
 const pages=[{title:'Список персонажей серии книг «Сумеречные маяки»',snippet:'Огни на скалах'}]
 const candidates=[{id:'880',kind:'cycle',titles:[group.work_name],author:writer.name}]
 const hints=await topicHints(text,new AbortController().signal,async()=>candidates,async()=>pages)
 assert.equal(hints[0].query,group.work_name)
 assert.equal(hints[0].readUrl,undefined)
 assert.deepEqual(await topicHints(text,new AbortController().signal,async()=>[{...candidates[0],kind:'novel'}],async()=>pages),[])
})

test('a real title and author in one query survive unrelated articles and multiple word orders',async t=>{
 const target=one(231,'Туманные причалы')
 t.mock.method(globalThis,'fetch',async url=>{
   if(new URL(url).pathname!=='/search-works')throw Error('Unexpected page')
   return Response.json([seed(target),{...seed(target),name_eng:'article',work_id:232,rusname:'Лебедева пишет Туманные причалы'}])
 })
 const app=createSearch([providers[0]])
 for(const q of ['Лебедева Туманные причалы','Туманные причалы Лебедева','Лебедева туман причал']){
   const [p]=await app.run(q)
   assert.equal(p.corrected,target.work_name,q)
   assert.deepEqual(p.books.map(b=>b.title),[target.work_name])
 }
})
