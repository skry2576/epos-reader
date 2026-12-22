import test from 'node:test'
import assert from 'node:assert/strict'
import {acquire,renewEdition} from '../web/lib/acquire.js'

const selected={id:'t1',title:'Вечер',source:'rutor',format:'fb2',complete:true,readUrl:'/api/files/rutor/1',language:'ru'}
const alternate={...selected,id:'d1',source:'publisher',format:'epub',readUrl:'/api/files/publisher/1'}
const signal=AbortSignal.timeout(4500)
const book=[{title:'Глава 1',paragraphs:['Рассказ']}]
test('download tries the chosen tracker once and accepts an identical work that arrived after failure',async()=>{
 const tried=[],available=[selected]
 const result=await acquire(selected,{signal,versions:()=>available,async waitForMore(){
   available.push({...alternate,id:'en',language:'en'},{...alternate,id:'part',complete:false},alternate)
   return true
 },async load(b){
   tried.push(b.id)
   if(b===selected)throw Error('Нет участников.')
   return book
 }})
 assert.deepEqual(tried,['t1','d1'])
 assert.deepEqual(result,{book:alternate,chapters:book})
})
test('skip a mislabeled extract and prefer a full direct edition before attempting another peer',async()=>{
 const result=await acquire(selected,{signal,versions:()=>[selected,{...selected,id:'t2'},alternate],
   async load(b){return b===selected?[{title:'Отрывок · 1'}]:book}})
 assert.equal(result.book,alternate)
})
test('an abort ends all retries even when the loader finishes during cancellation',async()=>{
 const ctl=new AbortController()
 let tries=0
 await assert.rejects(acquire(selected,{signal:ctl.signal,versions:()=>[alternate],async load(){
   tries++
   ctl.abort()
   return book
 }}),{name:'AbortError'})
 assert.equal(tries,1)
})
test('rejects an unavailable work with its source error, with a bound on retries',async()=>{
 let tries=0
 await assert.rejects(acquire(selected,{signal,versions:()=>Array.from({length:25},(_,i)=>({...alternate,id:String(i)})),
    async load(){tries++;throw Error('Нет доступной копии.')}}),/Нет доступной копии/)
 assert.equal(tries,4)
})

test('a stale search can renew only the exact opaque ID, URL and language from the same source',async()=>{
 const query='серия романов'
 async function refresh(title){
   return renewEdition(selected,query,signal,async url=>{
     const params=new URL(url,'http://localhost/').searchParams
     assert.equal(params.get('q'),query)
     assert.equal(params.get('lang'),'ru')
     return new Response([{id:'other',ok:true,books:[selected]},{id:selected.source,ok:true,books:[title]}]
       .map(packet=>JSON.stringify(packet)+'\n').join(''))
   })
 }
 assert.ok(await refresh(selected))
 for(const changes of [{id:'t2'},{readUrl:'/different'},{language:'en'},{complete:false}])
   assert.equal(await refresh({...selected,...changes}),false)
})

test('a stalled torrent has a head start, then the verified direct file wins and cancels the stalled request',async()=>{
 const events=[]
 const result=await acquire(selected,{signal:AbortSignal.timeout(1200),backupDelay:20,versions:()=>[alternate],
   async load(item,request){
     events.push(item.id)
     if(item===alternate)return book
     return new Promise((_,reject)=>request.addEventListener('abort',()=>{events.push('stop');reject(request.reason)}))
   }})
 assert.equal(result.book,alternate)
 assert.deepEqual(events,['t1','d1','stop'])
})
test('a partial backup never preempts the valid torrent and a receiving torrent does not cause duplicate requests',async()=>{
 for(const receiving of [false,true]){
   const seen=[]
   const result=await acquire(selected,{signal:AbortSignal.timeout(750),backupDelay:5,versions:()=>[alternate],
     async load(item,request,progress){
       seen.push(item.id)
       if(item===alternate)return [{title:'Отрывок · 1'}]
       if(receiving)progress('Передача',15)
       await new Promise(r=>setTimeout(r,25))
       return book
     }})
   assert.equal(result.book,selected)
   assert.deepEqual(seen,receiving?['t1']:['t1','d1'])
 }
})
