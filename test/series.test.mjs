import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createApp} from '../server/main.mjs'
import {createSearch} from '../server/search.mjs'
import {catalogWork,formatSeries,createSeries} from '../server/series.mjs'
import {wikidataSeries} from '../server/series-wikidata.mjs'
import {seriesForQuery,volumeIndex,bookCount} from '../web/lib/series.js'
import {providers} from '../server/russian.mjs'

const authors=[{id:12,name:'Иван Камышев',name_orig:'Ivan Kamyshev'}]
const book=(id,title,year,options={})=>({
  work_id:id,work_name:title,work_year:year,work_type_name:'novel',deep:1,authors,work_published:1,...options
})
const trilogy=book(70,'Северные моря',0,{work_type_name:'cycle',children:[
  book(90,'Пролог',2018,{authors:[{id:222,name:'Елена Крутая'}]}),
  book(71,'Зелёный мыс',2020,{work_name_alt:'Зелёный остров',work_name_orig:'Green Cape'}),
  book(710,'Отдельная глава',2020,{deep:2}),
  book(72,'Южный порт',2022),
  book(80,'Загадочный рассказ',2019,{work_type_name:'shortstory'}),
  book(85,'Все три книги',2024,{work_type_name:'collection'}),
  book(73,'Новый путь',2023),
  book(73,'Новое издание',2025),
  book(74,'Будущий роман',null,{work_published:0}),
  book(75,'Анонс',2028,{work_preparing:1})
]})
const middle=book(72,'Южный порт',2022,{parents:{cycles:[
  [{work_id:'10',work_type_id:'4'},{work_id:'70',work_type_id:'4'}]
]}})
const sample=()=>formatSeries(catalogWork(trilogy,70))
const controller=()=>new AbortController().signal

test('reading order uses the nearest cycle, skips chapters, other authors and unpublished books',async()=>{
 const calls=[]
 const resolver=createSeries({get:async url=>{
   calls.push(url)
   return url.endsWith('/72/extended')?middle:trilogy
 }})
 const lookup=id=>id==='fantlab'?[{id:'72',kind:'novel',titles:['Южный порт'],votes:600}]:[]
 const [a,b]=await Promise.all([resolver('Южный порт','ru',controller(),lookup),resolver('Южный порт','ru',controller(),lookup)])
 assert.deepEqual(a,b)
 assert.equal(a.id,'fl-70')
 assert.deepEqual(a.volumes.map(v=>v.title),['Зелёный мыс','Южный порт','Новый путь'])
 assert.equal(a.timeline,undefined)
 assert.equal(calls.length,2)
 assert.ok(calls.every(s=>/^https:\/\/api\.fantlab\.ru\/work\/(70|72)\/extended$/.test(s)))
 assert.equal((await resolver('Южный порт','ru',controller(),lookup)).volumes.length,3)
 assert.equal(calls.length,2)
})

test('a title and an alias highlight one volume, a series search does not guess a volume',()=>{
 const series=sample()
 assert.equal(seriesForQuery(series,'Зеленый мыс').index,0)
 assert.equal(seriesForQuery(series,'Зеленый остров').index,0)
 assert.equal(seriesForQuery(series,'Green Cape').index,0)
 assert.equal(seriesForQuery(series,'«Южный порт»').index,1)
 assert.equal(seriesForQuery(series,'Иван Камышев Новый путь').index,2)
 assert.equal(seriesForQuery(series,'Серия Северные моря').index,-1)
 assert.equal(seriesForQuery(series,'Холодный дождь'),undefined)
 assert.equal(seriesForQuery(series,''),undefined)
 assert.equal(volumeIndex(series,{title:'Южный порт',author:'Камышев, Иван'}),1)
 assert.equal(volumeIndex(series,{title:'Южный порт',author:'Другой Автор'}),-1)
 assert.equal(volumeIndex(series,{title:'Южный порт',author:'Автор не указан'}),-1)
 assert.equal(volumeIndex(series,{title:'Новый путь',author:'И. Камышев'}),2)
 assert.equal(volumeIndex(series,{title:'Южный порт. Сборник',author:'Иван Камышев'}),-1)
 assert.deepEqual([2,5,11,14,21,23,100].map(bookCount),['2 книги','5 книг','11 книг','14 книг','21 книга','23 книги','100 книг'])
})

test('story order is distinct from publication and stays linked by volume ID',()=>{
 const data=book(214574,'Три пути',null,{work_type_name:'cycle',children:[
   book(12,'Приквел',2024),book(10,'Начало',2003),book(11,'Продолжение',2004)
 ]})
 const s=formatSeries(catalogWork(data,214574))
 assert.deepEqual(s.volumes.map(v=>v.id),['fl-10','fl-11','fl-12'])
 assert.deepEqual(s.timeline,['fl-12','fl-10','fl-11'])
 assert.equal(s.timelineLabel,'По сюжету')
 assert.equal(seriesForQuery(s,'Приквел').index,2)
 const single=catalogWork({...trilogy,children:[trilogy.children[1]]},70)
 assert.equal(formatSeries(single),undefined)
 assert.throws(()=>catalogWork(trilogy,1234))
})

test('standalone titles, invalid identifiers and failed lookups do not invent a cycle',async()=>{
 let called=0
 const resolver=createSeries({get:async()=>{called++;throw Error('unavailable')}})
 const lookup=async id=>id==='fantlab'?[{id:'../../11',titles:['Путь'],kind:'cycle',votes:1}]:[]
 assert.equal(await resolver('Путь','ru',controller(),lookup),undefined)
 assert.equal(called,0)
 assert.equal(await resolver('Путь','ru',controller(),async id=>id==='fantlab'?[{id:'111',titles:['Путь'],kind:'cycle',votes:1}]:[]),undefined)
 assert.equal(called,1)
 assert.equal(await resolver('Другой запрос','ru',controller(),lookup),undefined)
 assert.equal(called,1)
})

test('series metadata and the search stream share one search request, without fake book records',async t=>{
 const requests=[]
 t.mock.method(globalThis,'fetch',async url=>{
   const path=new URL(url).pathname
   requests.push(path)
   if(path==='/search-works')return Response.json([
     {work_id:70,name_eng:'cycle',rusname:'Северные моря',markcount:600,all_autor_rusname:'Иван Камышев'}
   ])
   if(path==='/work/70/extended')return Response.json(trilogy)
   throw Error(path)
 })
 const search=createSearch([providers.find(s=>s.id==='fantlab')])
 const [series,packets]=await Promise.all([search.series('Северные моря'),search.run('Северные моря')])
 assert.equal(series.volumes.length,3)
 assert.deepEqual(packets[0].books,[])
 assert.equal(requests.filter(p=>p==='/search-works').length,1)
 assert.equal(requests.filter(p=>p==='/work/70/extended').length,1)
 assert.equal(JSON.stringify(packets).includes('candidates'),false)
})

test('Wikidata uses explicit ordinals, rejects a duplicate or missing number',async()=>{
 const claim=(id,n)=>({mainsnak:{datavalue:{value:{id}}},qualifiers:n?{P1545:[{datavalue:{value:String(n)}}]}:{}})
 const seed=[{work:'Q22',titles:['Полдень'],authors:['Q1'],series:['Q20'],author:'Ада Вега'}]
 const record=title=>({labels:{ru:{value:title}},claims:{P50:[claim('Q1')]}})
 const data={Q20:{...record('Сутки'),claims:{P527:[claim('Q22',2),claim('Q21',1)]}},Q21:record('Утро'),Q22:record('Полдень')}
 const get=async()=>({entities:data})
 const fetchSeries=()=>wikidataSeries('Полдень','ru',seed,get,controller())
 assert.deepEqual((await fetchSeries()).volumes.map(b=>b.title),['Утро','Полдень'])
 data.Q20.claims.P527[0]=claim('Q22',1)
 assert.equal(await fetchSeries(),undefined)
 data.Q20.claims.P527[0]=claim('Q22',3)
 assert.equal(await fetchSeries(),undefined)
 data.Q20.claims.P527[0]=claim('Q22')
 data.Q22.claims.P179=[claim('Q20',2)]
 assert.equal((await fetchSeries()).volumes[1].id,'wd-Q22')
})

test('/api/series validates input and remains independent of book download availability',async t=>{
 const server=await createApp({dbPath:':memory:',search:{async series(q,lang){
   assert.equal(lang,'ru')
   if(q==='Ошибка')throw Error('Source offline')
   return q==='Северные моря'?sample():undefined
 }}})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>new Promise(resolve=>server.close(resolve)))
 const get=(q,lang='ru')=>fetch('http://127.0.0.1:'+server.address().port+'/api/series?'+new URLSearchParams({q,lang}))
 assert.equal((await get('Я')).status,400)
 assert.equal((await get('Книга','bad')).status,400)
 assert.equal((await (await get('Северные моря.fb2')).json()).series.volumes.length,3)
 assert.equal((await (await get('Нет данных')).json()).series,null)
 assert.deepEqual(await (await get('Ошибка')).json(),{series:null,unavailable:true})
})

test('the popular main cycle outranks a different author with a homonymous book',async()=>{
 const calls=[]
 const get=async url=>{
   calls.push(url)
   if(url.endsWith('/70/extended'))return trilogy
   throw Error('Wrong author chosen')
 }
 const resolve=createSeries({get})
 const hints=[
   {id:'99',kind:'novel',titles:['Северные'],author:'Николай Макеев',votes:5},
   {id:'70',kind:'cycle',titles:['Северные моря'],author:'Иван Камышев',votes:9800}
 ]
 const result=await resolve('Северные','ru',controller(),async()=>hints)
 assert.equal(result.title,'Северные моря')
 assert.equal(calls.length,1)
 assert.equal(volumeIndex(result,{title:'Южный порт',author:'Иван Костин'}),-1)
})

test('an author-specific series lookup reuses cached metadata but respects the selected author',async t=>{
 const seen=[]
 t.mock.method(globalThis,'fetch',async url=>{
   const path=new URL(url).pathname
   seen.push(path)
   if(path==='/search-works')return Response.json([
     {work_id:72,name_eng:'novel',rusname:'Южный порт',markcount:10,all_autor_rusname:'Иван Камышев'}
   ])
   return Response.json(path.endsWith('/72/extended')?middle:trilogy)
 })
 const search=createSearch([providers.find(s=>s.id==='fantlab')])
 assert.equal((await search.series('Южный порт','ru',controller(),'Камышев Иван')).volumes.length,3)
 assert.equal(await search.series('Южный порт','ru',controller(),'Елена Орлова'),undefined)
 assert.equal(seen.filter(x=>x==='/search-works').length,1)
})

test('series UI binds progress and separate actions to the correct titles, and escapes metadata',async t=>{
 const cache=new Map()
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
   getItem:key=>cache.get(key),setItem:(key,value)=>cache.set(key,value)
 }})
 t.after(()=>{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage})
 const {seriesCard,seriesSheet,cachedSeries,rememberSeries}=await import('../web/views/series.js')
 const {state,downloads}=await import('../web/lib/store.js')
 const s=sample()
 s.title='Моря <тест>'
 s.timeline=['fl-72','fl-73','fl-71']
 s.timelineLabel='По сюжету'
 rememberSeries(s)
 assert.equal(cachedSeries(''),undefined)
 const hit=cachedSeries('Южный порт')
 const card=seriesCard(hit)
 assert.ok(card.includes('Книга 2 из 3')&&card.includes('&lt;тест&gt;')&&!card.includes('<тест>'))
 state.library=[{title:'Зелёный мыс',author:'И. Камышев',source:'file',id:'mine'}]
 state.progress.mine={percent:31}
 downloads.add('mine')
 const b={title:'Южный порт',author:'Иван Камышев',id:'second',source:'wiki'}
 const html=seriesSheet(s,1,[{b,versions:[b]}],'timeline')
 assert.ok(html.includes('На полке · 31%')&&html.includes('data-act="open" data-id="mine"'))
 assert.match(html,/data-act="download" data-id="second"/)
 assert.match(html,/data-act="series-find" data-id="fl-70" data-index="1"/)
 assert.equal((html.match(/aria-current="true"/g)||[]).length,1)
 assert.ok(html.indexOf('Южный порт')<html.indexOf('Зелёный мыс'))
 assert.ok(html.includes('По сюжету'))
 assert.equal(JSON.parse(cache.get('epos.series.v1'))[0].volumes.length,3)
})

test('the public fallback never seeds the shelf and includes only bibliographic metadata',async()=>{
 const {offlineSeries}=await import('../web/data/series.js')
 assert.ok(offlineSeries.length>=13)
 const titles=new Map(offlineSeries.map(s=>[s.id,s]))
 const metro=titles.get('fl-4350')
 assert.equal(seriesForQuery(metro,'Метро2034').index,1)
 assert.deepEqual(metro.volumes.map(v=>v.title),['Метро 2033','Метро 2034','Метро 2035'])
 const percy=titles.get('fl-138065')
 assert.equal(percy.volumes.length,7)
 assert.equal(seriesForQuery(percy,'Перси Джексон').index,-1)
 assert.equal(seriesForQuery(percy,'Море чудовищ').index,1)
 const saga=titles.get('fl-2959')
 assert.equal(saga.volumes[0].title,'Последнее желание')
 assert.equal(saga.volumes.find(v=>v.id===saga.timeline[0]).title,'Перекрёсток воронов')
 assert.equal(titles.get('fl-602239').volumes[0].title,'Задача трёх тел')
 for(const series of offlineSeries){
   assert.equal(seriesForQuery(series,''),undefined)
   assert.ok(series.source.startsWith('https://fantlab.ru/work'))
   assert.ok(series.volumes.length>=2)
   assert.equal(new Set(series.volumes.map(v=>v.id)).size,series.volumes.length)
   for(const v of series.volumes){
     const expected=['aliases','id','title','year']
     if(series.shared)expected.push('author','votes',...(v.cycle?['cycle']:[]))
     assert.deepEqual(Object.keys(v).sort(),expected.sort())
   }
 }
})
