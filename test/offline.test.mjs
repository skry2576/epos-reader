import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'

test('an offline import survives a reload and posts metadata before its saved position',async()=>{
 const data=new Map(),calls=[]
 const file={id:'file-2',title:'Утро на берегу',author:'Анна Иванова',source:'file',format:'epub',language:'ru',complete:true}
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
   getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)
 }})
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false}})
 globalThis.window=new EventTarget()
 globalThis.fetch=async(url,options={})=>{
   if(options.method==='GET')return Response.json(url==='/api/sources'?[]:{library:[],settings:{},progress:{},bookmarks:[]})
   const body=JSON.parse(options.body)
   calls.push([url,options.method,body])
   return Response.json(body)
 }
 const a=await import('../web/lib/store.js?before')
 await a.addBook(file,true)
 await a.progress(file.id,{percent:33,chapter:2,offset:103})
 assert.equal(calls.length,0)
 assert.deepEqual(JSON.parse(data.get('epos.state')).library,[file])
 const b=await import('../web/lib/store.js?after')
 navigator.onLine=true
 await b.startStore()
 await setImmediate()
 assert.equal(b.state.progress[file.id].offset,103)
 assert.equal(b.getBook(file.id).title,file.title)
 assert.deepEqual(calls.map(v=>v.slice(0,2)),[['/api/library','POST'],['/api/progress/file-2','PUT']])
 assert.deepEqual(calls[0][2],file)
 assert.deepEqual(JSON.parse(data.get('epos.pending')),[])
})
