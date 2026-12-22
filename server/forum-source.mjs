import {readFile} from 'node:fs/promises'
import {promisify} from 'node:util'
import {gunzip} from 'node:zlib'
import {createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {forumHTML,forums,parseList,pageURL} from './forum-index.mjs'
import {forumRow,matchKey,forumCandidates,contents,editions,selectFile} from './forum-books.mjs'
import {authorMagnet,booktracker as authors} from './booktracker.mjs'
import {relatedAuthor} from './rutor.mjs'
import {withMagnet} from './peers.mjs'
import {fetchSelected,torrentBook,plain} from './tracked-books.mjs'
import {timed} from './network.mjs'

let reading
async function unpack(){
 const packed=await readFile(new URL('./forum-snapshot.json.gz',import.meta.url))
 // Fewer trips through the shared DNS/file worker pool on a cold phone.
 const json=await promisify(gunzip)(packed,{chunkSize:512*1024,maxOutputLength:24*1024*1024})
 const {version,records}=JSON.parse(json)
 if(version!==1)throw Error('Устаревший формат каталога.')
 const data={}
 for(const source of Object.keys(forums)){
   data[source]=records[source].map(([topic,label,seeders,section,start,titleKey,authorKey,collection,inside])=>
     ({topic:String(topic),label,seeders,section,start,titleKey,authorKey,collection:!!collection,inside}))
 }
 return data
}
export function prepareForumIndex(){
 return reading??=unpack().catch(e=>{reading=undefined;throw e})
}
export async function forumIndex(source){
 return (await prepareForumIndex())[source]
}

export function nnmMagnet(page,row){
 const title=page.match(/<a\b[^>]*class="maintitle"[^>]*href="viewtopic\.php\?t=(\d{1,9})"[^>]*>([\s\S]{1,1600}?)<\/a>/i)
 if(!title||title[1]!==row.topic||matchKey(plain(title[2]))!==matchKey(row.label))throw Error('Не удалось проверить название раздачи.')
 // Only accept the public magnet from the forum attachment control.
 // Never follow a download script or a link supplied by a comment.
 const m=page.match(/<a\b[^>]*href="download\.php\?id=\d{1,10}"[^>]*>Скачать<\/a>[\s\S]{0,320}?<a\b[^>]*href="magnet:\?xt=urn:btih:([0-9a-f]{40})"[^>]*title="Примагнититься"/i)
 if(!m)throw Error('Нет открытой ссылки на раздачу.')
 if(/\.(?:zip|rar|7z)\.torrent\s*<\/b>/i.test(page))throw Error('Книга внутри архива.')
 return {hash:m[1].toLowerCase(),trackers:[],publicMagnet:true}
}
export function ddMagnet(raw){
 const uri=new URL(plain(raw))
 const hash=uri.searchParams.get('xt')?.match(/^urn:btih:([0-9a-f]{40})$/i)?.[1]
 const trackers=uri.searchParams.getAll('tr').filter(v=>/^https?:\/\/ddgroupclub\.win\/bt\/announce\.php\?uk=$/.test(v))
 if(uri.protocol!=='magnet:'||!hash||!trackers.length)throw Error('У раздачи нет открытого трекера.')
 // The website's announce service requires an account. Never send a
 // credential, announce to it or treat its counters as public peers.
 return {hash:hash.toLowerCase(),trackers:[],publicMagnet:true}
}
const keyFor=(row,book)=>row.topic+'/'+createHash('sha256').update(JSON.stringify(
 [matchKey(book.original),matchKey(book.author),book.filename||''])).digest('hex').slice(0,24)
const expired=()=>Object.assign(Error('Для проверки раздачи обновите поиск.'),{code:'EXPIRED_EDITION'})
const life=15*60*1000

// Query the bundled headings locally. Verify only the few best matches with
// the public site. Cached values hold extracted metadata, not HTML or files.
export function forumProvider(source,{index=forumIndex,read=forumHTML,magnet=withMagnet,fetchBook=fetchSelected,
   interval=forums[source].delay,legacy=source==='booktracker'?authors:null}={}){
 const site=forums[source],offers=new Map(),pages=new Map()
 let next=0
 async function open(url,signal,parse){
   signal.throwIfAborted()
   const cached=pages.get(url)
   if(cached?.until>Date.now())return cached.data
   while(next>Date.now()){
     await wait(next-Date.now(),undefined,{signal})
     const hit=pages.get(url)
     if(hit?.until>Date.now())return hit.data
   }
   signal.throwIfAborted()
   next=Date.now()+interval
   const page=await read(source,url,signal)
   signal.throwIfAborted()
   const data=parse(page)
   if(pages.size>=80)pages.delete(pages.keys().next().value)
   pages.set(url,{data,until:Date.now()+life})
   return data
 }
 async function check(row,signal){
   if(source==='ddgroup'){
     let current
     // New posts can push a row across the pagination boundary.
     for(const offset of new Set([row.start,row.start+50,Math.max(0,row.start-50)])){
       const list=await open(pageURL(source,row.section,offset),signal,h=>parseList(h,source,row.section,offset))
       current=list.rows.find(r=>r.topic===row.topic&&matchKey(r.label)===matchKey(row.label))
       if(current)break
       if(!list.next&&offset===row.start&&!offset)break
     }
     if(!current)throw Error('Раздача больше не указана в разделе.')
     const link=ddMagnet(current.magnet)
     const items=row.collection?await open(row.url,signal,h=>contents(h,row)):[]
     return {link,items,seeders:current.seeders}
   }
   return open(row.url,signal,h=>{
     if(source==='nnm')return {link:nnmMagnet(h,row),items:[]}
     const title=plain(h.match(/<title[^>]*>([\s\S]{1,1200}?) :: Книжный трекер<\/title>/i)?.[1])
     if(!title||matchKey(title)!==matchKey(row.label))throw Error('Изменилось название раздачи.')
     return {link:{...authorMagnet(h,row.topic),publicMagnet:true},items:row.collection?contents(h,row):[]}
   })
 }
 return {
   id:source,label:site.label,torrent:true,scoped:true,authorSearch:source!=='nnm',timeout:23000,
   ...(legacy?.warm?{warm:legacy.warm}:{}),
   async search(q,signal,lang='ru',getTitles,meta={}){
     if(!['ru','all'].includes(lang)||matchKey(q).length<3)return []
     signal.throwIfAborted()
     // The shared authors feed can refresh while the bundled index opens.
     // Leave room for returning confirmed rows before the provider deadline.
     const deadline=Date.now()+21000
     const authorRows=legacy?Promise.resolve().then(()=>legacy.search(q,signal,lang)).catch(()=>[]):null
     const scope=meta.context||{},rows=await index(source)
     signal.throwIfAborted()
     let matches=forumCandidates(rows,q,scope)
     if(source!=='nnm'&&!scope.series&&getTitles&&!matches.some(r=>r.titleKey===matchKey(q))){
       const related=await Promise.race([getTitles(),wait(1600,[],{signal,ref:false})])
       const writer=relatedAuthor(q,related)
       if(writer)matches=forumCandidates(rows,q,scope,writer)
     }
     const results=[]
     if(authorRows){
       results.push(...await authorRows)
       signal.throwIfAborted()
       const old=new Set(results.map(b=>b.id))
       matches=matches.filter(r=>!old.has(source+'-'+r.topic))
     }
     let checked=0,failed=0
     const start=Date.now()
     for(const item of matches.slice(0,source==='ddgroup'?3:4)){
       const remaining=deadline-Date.now()
       // Never cache "nothing found" when the index yielded a candidate
       // but the time budget was exhausted before its first verification.
       if(remaining<=0||Date.now()-start>8000){failed++;break}
       const row=forumRow(source,item)
       if(!row)continue
       let data
       try{data=await check(row,timed(signal,Math.min(14500,remaining)))}
       catch{signal.throwIfAborted();failed++;continue}
       checked++
       // The index's last recorded seed count is a ranking hint, not live availability.
       row.seeders=data.seeders
       const matched=new Set()
       for(const edition of editions(row,data.items,q,scope).slice(0,500)){
         const identity=edition.workId||matchKey(edition.title)+'|'+matchKey(edition.author)
         if(matched.has(identity))continue
         matched.add(identity)
         const key=keyFor(row,edition)
         const b=torrentBook({...row,...edition},key,edition.format)
         for(const name of ['seriesId','seriesTitle','workId','popularity','cycle'])if(edition[name])b[name]=edition[name]
         if(!offers.has(key)&&offers.size>=3500)offers.delete(offers.keys().next().value)
         offers.set(key,{row,edition,link:data.link,until:Date.now()+life})
         results.push(b)
       }
       if(results.length>=12||results.some(b=>matchKey(b.title)===matchKey(q)))break
     }
     if(!checked&&failed&&!results.length)throw Error('Не удалось проверить раздачи.')
     return results.slice(0,500)
   },
   async download(key,signal,allowPeers){
     if(!allowPeers)throw Error('Для сети BitTorrent нужен локальный сервер читалки.')
     if(legacy&&/^[1-9]\d{0,8}$/.test(key))return legacy.download(key,signal,true)
     const offer=offers.get(key)
     if(!offer||offer.until<Date.now())throw expired()
     const {link,row,edition}=offer
     return magnet(link.hash,link.trackers,signal,torrent=>{
       const file=selectFile(torrent,row,edition)
       return fetchBook(torrent,file.index,signal,true)
     },{publicMagnet:link.publicMagnet===true})
   }
 }
}
export const forumBooks=['booktracker','nnm','ddgroup'].map(id=>forumProvider(id))
