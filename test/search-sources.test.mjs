import test from 'node:test'
import assert from 'node:assert/strict'
import {createSearch} from '../server/search.mjs'

function groupedLibraries(started,gate,ready){
 return Array.from({length:9},(_,i)=>({
   id:'lib'+i,label:'Library '+i,
   async search(){
     started.push(i)
     if(i===3)ready.resolve()
     if(i<4)await gate.promise
     return []
   }
 }))
}

test('Библиотеки подключаются группами и быстрые ответы освобождают следующую группу',async()=>{
 const started=[],gate=Promise.withResolvers(),ready=Promise.withResolvers()
 const search=createSearch(groupedLibraries(started,gate,ready))
 const pending=search.run('Долгая дорога')
 await ready.promise
 assert.deepEqual(started,[0,1,2,3])
 gate.resolve()
 const packets=await pending
 assert.deepEqual(started,[0,1,2,3,4,5,6,7,8])
 assert.equal(packets.length,9)
 assert.ok(packets.every(p=>p.ok))
})

test('При смене запроса сервер не начинает отложенные обращения к библиотекам',async()=>{
 const started=[],gate=Promise.withResolvers(),ready=Promise.withResolvers()
 const ctrl=new AbortController()
 const search=createSearch(groupedLibraries(started,gate,ready))
 const pending=search.run('Долгая дорога',()=>assert.fail('Cancelled packet'),'ru',ctrl.signal)
 await ready.promise
 ctrl.abort()
 gate.resolve()
 assert.deepEqual(await pending,[])
 assert.deepEqual(started,[0,1,2,3])
})

test('Зависший каталог не блокирует поиск в следующих библиотеках',async()=>{
 const started=[],gate=Promise.withResolvers(),ready=Promise.withResolvers()
 const search=createSearch(groupedLibraries(started,gate,ready))
 const order=[]
 const packets=await search.run('Долгая дорога',p=>{
   order.push(p.id)
   if(p.id==='lib4')gate.resolve()
 })
 assert.equal(order[0],'lib4')
 assert.equal(packets.length,9)
 assert.ok(packets.every(p=>p.ok))
})

test('Список поиска показывает только подключения API и сохраняет подписи импортированных книг',async t=>{
 const data=new Map()
 for(const [name,value] of Object.entries({
   localStorage:{getItem:key=>data.get(key)??null,setItem:(key,v)=>data.set(key,v)},
   window:new EventTarget()
 })){
   const old=Object.getOwnPropertyDescriptor(globalThis,name)
   Object.defineProperty(globalThis,name,{configurable:true,value})
   t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name])
 }
 let sources=createSearch().sources
 t.mock.method(globalThis,'fetch',async url=>{
   if(url==='/api/sources')return Response.json(sources)
   assert.equal(url,'/api/state')
   return Response.json({library:[],settings:{},progress:{},bookmarks:[]})
 })
 const {startStore,labels,torrentSources,downloadableSources}=await import('../web/lib/store.js')
 const {sourcesList,sourceCount,searchState}=await import('../web/views/search.js')
 await startStore()
 searchState.term='поиск'
 const rows=sourcesList()
 assert.equal(sourceCount(),sources.length)
 assert.equal(rows.match(/class="source-state"/g).length,sources.length)
 assert.match(rows,/проверено 0 из 6/)
 assert.doesNotMatch(rows,/Импорт списка|ReadEra|Goodreads|Мой файл/)
 assert.equal(labels.catalog,'Импорт списка')
 assert.equal(labels.readera,'ReadEra')
 assert.equal(labels.goodreads,'Goodreads')
 // A new API response may have fewer sources than the previous one.
 sources=sources.filter(p=>p.id==='wiki')
 await startStore()
 assert.equal(sourceCount(),1)
 assert.equal(torrentSources.size,0)
 assert.deepEqual([...downloadableSources],['wiki'])
 assert.doesNotMatch(sourcesList(),/Торрент-источники|NNM-Club|DDGroupClub/)
})
