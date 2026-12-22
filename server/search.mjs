import {wikiFor} from '../web/lib/wikibooks.js'
import {providers as classics} from './classics.mjs'
import {catalogContext} from './catalog-context.mjs'
import {topicPhrase,topicHints} from './topic-hints.mjs'
import {createSeries} from './series.mjs'
import {sameAuthor} from '../web/lib/series.js'
import {discover} from '../web/lib/discovery.js'
import {coollib} from './opds.mjs'
import {flibusta} from './flibusta.mjs'
import {ramzes} from './ramzes.mjs'
import {gutenberg} from './gutenberg.mjs'
import {dracor,wolneLektury} from './editions.mjs'
import {rutor} from './rutor.mjs'
import {academic} from './academic.mjs'
import {forumBooks,prepareForumIndex} from './forum-source.mjs'
import {iaTorrents} from './ia-torrents.mjs'
import {archiveOpen} from './archive-open.mjs'
import {pushdom} from './pushdom.mjs'
import {providers as globalProviders} from './global.mjs'
import {providers as ru} from './russian.mjs'
import {providers as web} from './websearch.mjs'
export const providers = [
 rutor,...forumBooks,iaTorrents,academic,
 flibusta,
 ...globalProviders.filter(provider=>provider.id==='openlibrary'),
 {id:'wiki',label:'Викитека',async search(q,signal,language){
    const lang=language==='all'?(/[а-яё]/i.test(q)?'ru':'en'):language
    return (await wikiFor(lang).search(q,signal)).map(b=>({...b,language:lang}))
 }},
 ...classics,pushdom,coollib,ramzes,dracor,gutenberg,wolneLektury,archiveOpen,
 ...ru, ...globalProviders.filter(provider=>provider.id!=='openlibrary'), ...web
]
// Release the next group early when the current group finishes. A slow
// provider must not hold back all the other libraries or a cancelled query.
async function waitForGroup(tasks,ms,signal){
 if(!tasks.length||signal?.aborted)return
 let timer,stop
 const timeout=new Promise(resolve=>{
   stop=resolve
   timer=setTimeout(resolve,ms)
   signal?.addEventListener('abort',stop,{once:true})
 })
 try{await Promise.race([Promise.all(tasks),timeout])}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',stop)}
}
export function createSearch(sources=providers,timeout=8000){
 const hasForums=sources.some(s=>forumBooks.includes(s))
 const cache=new Map(), inflight=new Map(),metadata=new WeakMap()
 const resolveSeries=createSeries()
 // Several readers can share one catalogue request. Cancel only when the
 // final reader has left so old keystrokes do not occupy the tracker queue.
 async function subscribe(job,listener){
   job.readers++
   const leave=()=>{
     if(--job.readers===0&&!job.finished)job.controller.abort()
   }
   listener?.addEventListener('abort',leave,{once:true})
   try{return await job.promise}
   finally{
     listener?.removeEventListener('abort',leave)
     if(!listener?.aborted)leave()
   }
 }
 async function one(provider,query,lang,listener,context) {
   const {id,label}=provider
   const scope=provider.scoped&&context?.series?context:null
   const start=Date.now(), key=id+'|'+lang+'|'+query.toLowerCase()+
     (scope?'|'+[scope.series.id,scope.volume?.id,scope.focus].join(':'):'')
   if(listener?.aborted)return {id,label,ok:false,books:[]}
   if(cache.get(key)?.expires>start)return cache.get(key).value
   const pending=inflight.get(key)
   if(pending&&!pending.controller.signal.aborted)return subscribe(pending,listener)
   const job={readers:0,controller:new AbortController()}
   job.promise=(async()=>{
     try{
       const signal=AbortSignal.any([job.controller.signal,AbortSignal.timeout(provider.timeout||timeout)])
       const fl=provider.authorSearch&&sources.find(p=>p.id==='fantlab')
       const meta=scope?{context:scope}:{}
       const related=fl?async()=>{
         const packet=await one(fl,query,lang,signal)
         meta.cycles=(metadata.get(packet)||[]).filter(s=>s.kind==='cycle'||s.kind==='epic')
         return packet.books
       }:undefined
       const rows=await Promise.race([
         provider.search(query,signal,lang,related,meta),
         new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
       ])
       signal.throwIfAborted()
       const found=new Map()
       for (const b of rows){
         if(!/^[A-Za-z0-9_-]{1,100}$/.test(b.id)||!b.title||!/^https:\/\//.test(b.url)) continue
         found.set(b.id,{...b,author:String(b.author||'Автор не указан').slice(0,240), title:String(b.title).slice(0,240),source:id})
       }
       const value={id,label,ok:true,books:[...found.values()].slice(0,provider.scoped?500:12).map(b=>provider.torrent?{...b,torrent:true}:b),...(provider.torrent?{torrent:true}:{})}
       if(meta.candidates)metadata.set(value,meta.candidates)
       // A cached manifest can contain hundreds of matches. Bound the
       // retained list separately from small bibliographic packets.
       if(value.books.length<=40)cache.set(key,{value,expires:start+600000})
       if(cache.size>700) cache.delete(cache.keys().next().value)
       return value
     }catch{
       return {id,label,ok:false,books:[]}
     }
   })().finally(()=>{
     job.finished=true
     if(inflight.get(key)===job)inflight.delete(key)
   })
   inflight.set(key,job)
   return subscribe(job,listener)
 }
 const fl=sources.find(s=>s.id==='fantlab')
 async function refine(plan,language,signal){
   if(!fl||plan.series||!['ru','all'].includes(language))return plan
   const lookup=async term=>{
     const packet=await one(fl,term,language,signal)
     return {...packet,candidates:metadata.get(packet)||[]}
   }
   const load=(seed,label)=>resolveSeries(label,language,signal,async id=>
     id==='fantlab'?[{...seed,titles:[label]}]:[])
   try{
     const detail=await catalogContext(plan.term,language,lookup,load,signal)
     if(detail)return {...plan,...detail}
   }catch{/* A missing or slow bibliography must never block a literal search. */}
   return plan
 }
 return {
   sources:sources.map(({id,label,download,downloads,torrent})=>({id,label,...(torrent?{torrent:true}:{}),...(download||downloads||['wiki','ruslit','rsd','pushdom','archiveopen','openlibrary'].includes(id)?{downloads:true}:{})})),
   async series(query,language='ru',signal=AbortSignal.timeout(10000),author=''){
     if(!author){
       const base=discover(query,language)
       const plan=await refine(base,language,signal)
       if(plan.series?.shared||plan.series&&plan!==base)return plan.series
       query=plan.term
     }
     const lookup=async id=>{
       const provider=sources.find(s=>s.id===id)
       if(!provider)return []
       const packet=await one(provider,query,language,signal)
       const hints=metadata.get(packet)||[]
       return author?hints.filter(h=>sameAuthor(h.author,author)||sameAuthor(h.originalAuthor,author)):hints
     }
     return resolveSeries(query,language,signal,lookup)
   },
   async run(query,send=()=>{},language='ru',signal,{literal=false}={}){
     if(signal?.aborted)return []
     // Local decompression overlaps the initial catalogue lookup. An unreadable
     // snapshot is handled by its own providers and leaves the others running.
     if(hasForums&&query.length>=3&&['ru','all'].includes(language))prepareForumIndex().catch(()=>{})
     const base=literal?{term:query}:discover(query,language)
     const topic=!literal&&!base.series&&fl&&topicPhrase(query,language)
     let suggestions
     if(topic){
       const timeout=AbortSignal.timeout(4700)
       const stop=signal?AbortSignal.any([timeout,signal]):timeout
       suggestions=topicHints(topic,stop,async title=>{
         const packet=await one(fl,title,language,stop)
         return metadata.get(packet)||[]
       }).catch(()=>[])
     }
     let plan=base
     if(!literal&&fl&&!base.series){
       const deadline=AbortSignal.timeout(3000)
       const scope=signal?AbortSignal.any([signal,deadline]):deadline
       const timeout=new Promise(resolve=>scope.addEventListener('abort',()=>resolve(base),{once:true}))
       plan=await Promise.race([refine(base,language,scope),timeout])
       if(signal?.aborted)return []
     }
     query=plan.term
     const notify=p=>{if(!signal?.aborted)send(p)}
     let sentContext=false
     async function runSource(source){
       const packet=await one(source,query,language,signal,plan)
       let result=plan.corrected?{...packet,corrected:plan.corrected}:packet
       if(!sentContext&&plan!==base&&plan.series){
         sentContext=true
         result={...result,context:{seriesId:plan.series.id,term:plan.term,focus:plan.focus,volumeId:plan.volume?.id}}
       }
       if(source===fl&&suggestions&&!plan.series){
         const hints=[...(plan.topicHints||[]),...await suggestions]
         if(hints.length)result={...result,hints}
       }
       notify(result)
       return result
     }
     // Start discovery first. A slow tracker cannot withhold results from
     // other libraries, and a later torrent still wins within the same work.
     const primary=sources.filter(p=>p.torrent).map(runSource)
     await waitForGroup(primary,550,signal)
     if(signal?.aborted)return []
     // Avoid starting all DNS/TLS handshakes together on a phone.
     // A stalled batch gets at most 1.6 s head start over the next one.
     const libraries=sources.filter(p=>!p.torrent),fallback=[]
     for(let i=0;i<libraries.length;i+=4){
       if(signal?.aborted)return []
       const group=libraries.slice(i,i+4).map(runSource)
       fallback.push(...group)
       if(i+4<libraries.length)await waitForGroup(group,1600,signal)
     }
     return Promise.all([...primary,...fallback])
   }
 }
}
