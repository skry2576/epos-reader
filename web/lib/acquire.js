import {canDownload,isTorrent} from './rank.js'

const priority=b=>Number(!isTorrent(b))*20+Number(['epub','fb2','fb2.zip'].includes(b.format))*4+
 Number(b.complete===true)*2+Number(b.format!=='txt')

// The reader can tap while other providers are still streaming in. Re-read
// the same edition group on each failure. Never switch language or work.
export async function acquire(first,{signal,load,report,versions=()=>[],waitForMore,backupDelay=7500}){
 const tried=new Set()
 let candidate=first, error
 const deadline=Date.now()+12000
 const next=(directOnly=false)=>versions()
   .filter(v=>!tried.has(v.id)&&v.language===first.language&&canDownload(v)&&(!directOnly||!isTorrent(v)))
   .sort((a,b)=>priority(b)-priority(a))[0]

 async function attempt(book,stop,progress){
   tried.add(book.id)
   if(!canDownload(book))throw Error('Полный текст пока недоступен.')
   const combined=AbortSignal.any([signal,stop.signal])
   const chapters=await load(book,combined,progress)
   combined.throwIfAborted()
   if(!chapters?.length||!canDownload(book)||chapters[0].title.startsWith('Отрывок · ')){
     throw Error('Источник вернул только часть книги.')
   }
   return {book,chapters}
 }

 while(tried.size<4){
   signal.throwIfAborted()
   if(!candidate){
     candidate=next()
     if(!candidate){
       const left=deadline-Date.now()
       if(left>0&&await waitForMore?.(signal,left))continue
       throw error
     }
     report?.('Пробую другой источник…')
   }
   const stop=new AbortController()
   let timer,receiving=false
   try{
     const primary=attempt(candidate,stop,(text,bytes)=>{
       if(bytes>0)receiving=true
       if(!stop.signal.aborted)report?.(text)
     })
     if(candidate!==first||!isTorrent(first))return await primary
     // A slow swarm gets a head start. If no book bytes have arrived and a
     // direct copy exists, keep both transfers alive until one parses fully.
     const result=await Promise.race([primary,new Promise(resolve=>{timer=setTimeout(resolve,backupDelay)})])
     if(result)return result
     const direct=!receiving&&next(true)
     if(!direct)return await primary
     report?.('Раздача отвечает медленно. Проверяю вторую копию…')
     const backup=attempt(direct,stop,text=>{if(!stop.signal.aborted)report?.(text)})
     return await Promise.any([primary,backup])
   }catch(e){
     signal.throwIfAborted()
     error=e instanceof AggregateError?e.errors.at(-1):e
     candidate=null
   }finally{
     clearTimeout(timer)
     stop.abort()
   }
 }
 throw error
}

// A search tab can outlive the provider's short-lived permission to fetch a
// particular file. Reissue the search and require an identical opaque ID.
export async function renewEdition(book,query,signal,request=fetch){
 const lookup=new AbortController()
 const searchSignal=AbortSignal.any([signal,lookup.signal,AbortSignal.timeout(26000)])
 try{
   const params=new URLSearchParams({q:query||book.title,lang:book.language||'ru',stream:'1'})
   const response=await request('/api/search?'+params,{signal:searchSignal})
   if(!response.ok)return false
   let pending=''
   for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
     pending+=chunk
     const lines=pending.split('\n')
     pending=lines.pop()
     for(const line of lines){
       const packet=JSON.parse(line)
       if(packet.id!==book.source)continue
       return packet.ok&&packet.books.some(v=>v.id===book.id&&v.readUrl===book.readUrl&&v.language===book.language&&canDownload(v))
     }
   }
   return false
 }finally{lookup.abort()}
}
