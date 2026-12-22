import {setTimeout as sleep} from 'node:timers/promises'
import {boundedFetch,timed} from './network.mjs'
import {norm} from './index-cache.mjs'
import {latin} from './ramzes.mjs'
import {MAX_TORRENT,formatOf} from '../web/lib/formats.js'
import {releaseTitle,torrentBook,verifyTorrent,uniqueFiles,fetchSelected} from './tracked-books.mjs'
import {belongsTo,byWriter,fileInfo,fitsScope} from './collection.mjs'
import {searchKey,roman} from '../web/lib/search-text.js'
import {sameAuthor} from '../web/lib/series.js'

const site='https://rutor.info'
const category=site+'/search/0/11/000/0/'
const base='https://d.rutor.info/download/'
const timeouts=new Map()
// Respect the tracker’s published delay. Never queue a stream of stale keystrokes.
async function read(url,limit,signal){
 const host=new URL(url).hostname
 const start=Date.now()
 let wait
 while((wait=(timeouts.get(host)||0)-Date.now())>0){
   if(Date.now()-start+wait>6300)throw Error('Трекер занят.')
   await sleep(wait,undefined,{signal})
 }
 signal?.throwIfAborted()
 timeouts.set(host,Date.now()+3100)
 return boundedFetch(url,limit,{signal})
}
const translit=str=>latin(str).replace(/(?:y|i|j)/g,'i').replace(/(?:kh|h)/g,'h')
  .replace(/(?:shch|sch)/g,'sch').replace(/[^a-z0-9]/g,'')
const tokens=str=>searchKey(str).split(' ').filter(Boolean)
const numeric=/^\d+$/
const matches=(name,term)=>{
 const words=tokens(name),query=tokens(term)
 const key=translit(name)
 return query.length>0&&query.every(word=>{
   if(numeric.test(word))return words.includes(word)||words.some(w=>w.replace(/[^\d]/g,'')===word)
   // Short words are meaningful in titles. Matching them inside an unrelated
   // word would turn a search for a title into a search for arbitrary syllables.
   if(query.length>1&&word.length<=3)return words.includes(word)||words.some(w=>/^[a-z]+$/.test(w)&&translit(w)===translit(word))
   return words.some(w=>w.includes(word))||translit(word).length>=3&&key.includes(translit(word))
 })
}

export function trackerResults(html,query){
 if(!/<title>\s*rutor\.info\s*::\s*Поиск/i.test(html))throw Error('Нет ответа книжного раздела трекера.')
 const result=[]
 for(const [text] of html.matchAll(/<tr class="(?:gai|tum)">[\s\S]*?<\/tr>/g)){
   const entry=text.match(/<a href="(\/torrent\/([1-9]\d{0,9})\/[^"]{0,550})">([\s\S]{1,700}?)<\/a>/i)
   if(!entry)continue
   const [,path,id,raw]=entry
   const details=releaseTitle(raw)
   if(!details||!matches(raw,query)||!/[а-яё]/i.test(raw)||/(?:\b(?:eng|ukr|german|french|english|pl|esp|ita)\b|(?:укр|англ|нем|фр)\.|україн|на английском)/i.test(raw))continue
   const seeders=Number(text.match(/class="green"[^>]*>[\s\S]{0,170}?(?:&nbsp;|\s)(\d+)<\/span>/i)?.[1])
   if(!Number.isInteger(seeders)||seeders<1||!text.includes('//d.rutor.info/download/'+id+'"'))continue
   const hash=text.match(/href="magnet:\?xt=urn:btih:([0-9a-f]{40})[&"]/i)?.[1]
   if(!hash)continue
   const url=new URL(path,site)
   if(url.origin!==site||!url.pathname.startsWith('/torrent/'+id+'/'))continue
   const collection=/сборник|антологи|собрание|серия|серии |проект |цикл |(?:\d+|несколько)\s+(?:книг|произведен|томов|штук)/i.test(raw)
   result.push({...details,source:'rutor',id,hash:hash.toLowerCase(),url:url.href,language:'ru',seeders,collection})
 }
 // A popular anthology can mention the author in just one file. For an
 // author lookup, check their own collected works before mixed releases.
 const weight=row=>Number(norm(row.title)===norm(query))*1000+Number(!row.collection)*60+Math.min(50,row.seeders)+
   (row.collection&&sameAuthor(row.author,query)?/собрание (?:сочинений|произведений)|\d{2,4}\s+(?:книг|томов|произведений)/iu.test(row.title)?150:55:0)
 return result.sort((a,b)=>weight(b)-weight(a))
}

// An author catalogue often uses a single release title for the entire
// bibliography. Find the author from matching works, never from a per-title list.
export function relatedAuthor(term,books){
 const q=norm(term)
 if(q.length<4)return
 const names=new Map(),exactVotes=new Map()
 for(const b of books){
   const title=norm(b.title)
   const author=b.author?.trim()
   if(!author||author.includes(',')||author.length>70||!/^[а-яё][а-яё .-]+$/iu.test(author)||norm(author)===q||author==='Автор не указан')continue
   if(!title.includes(q)||/^(автор неизвестен|коллективный автор|разные авторы|антология)$/i.test(author))continue
   if(title===q)exactVotes.set(author,Math.max(exactVotes.get(author)||0,Number(b.popularity)||0))
   const points=(title===q?120:title.startsWith(q+' ')?25:5)+Math.min(10,Math.log2((Number(b.popularity)||0)+1))
   names.set(author,(names.get(author)||0)+points)
 }
 const [best,runner]=[...exactVotes].sort((a,b)=>b[1]-a[1])
 if(best&&best[1]>=20&&best[1]>4*(runner?.[1]||0))return best[0]
 const [first,second]=[...names].sort((a,b)=>b[1]-a[1])
 if(first&&first[1]>=25&&(!second||first[1]>second[1]*1.2))return first[0]
}
// Match legacy Latin file names only when the whole normalized stem is
// accounted for by a known author and a matching catalogue title.
function nativeTitle(info,titles){
 if(!/^[^а-яё]*[a-z][^а-яё]*$/i.test(info.title))return info
 const name=translit(info.title)
 const author=translit(info.author)
 for(const book of titles){
   if(!book.author||!/[а-яё]/i.test(book.title)||translit(book.author)!==author)continue
   const title=translit(book.title)
   const family=translit(tokens(book.author).at(-1))
   if(name===title||name===family+title||name===author+title)
     return {...info,title:book.title,author:book.author}
 }
 return info
}
export function releaseBooks(row,torrent,q,titles=[],scope={}){
 const choices=uniqueFiles(torrent)
 const authorOnly=matches(row.author,q)
 if(!choices.length)return []
 const many=choices.length>1||row.collection&&torrent.multi
 const seriesRelease=many&&belongsTo(row,scope.series)
 const group=seriesRelease||many&&byWriter(row,scope.series)?scope.series:null
 // In a named collection the series often exists only in the release
 // heading. Do not require each of its files to repeat that heading.
 const named=many&&row.collection&&matches(row.title,q)&&searchKey(q).length>=4&&
   !/^(?:книги|сборник|серия|цикл|собрание|собрание сочинений|проект)$/.test(searchKey(q))
 const result=[]
 for(const item of choices){
   const info=many?nativeTitle(fileInfo(item,row,group),titles):row
   if(!info.title)continue
   // Trackers can label an entire publisher or author collection with
   // one series name. For an author's cycle require a confirmed volume.
   if(group&&!group.shared&&!info.workId)continue
   if(group?!fitsScope(info,scope,item.name):
     !authorOnly&&!named&&!matches([info.title,info.author].join(' '),q))continue
   if(!authorOnly&&/^\d{4}$/.test(info.title)&&norm(info.title)!==norm(q))continue
   if(many&&/^(?:том|часть|book|vol|part)?\s*\d{1,3}$/i.test(info.title))continue
   const key=row.id+'/'+item.index+'-'+row.hash
   const book=torrentBook({...row,...info},key,formatOf(item.name))
   if(group)Object.assign(book,{seriesTitle:group.title,seriesId:group.id,
     workId:info.workId,cycle:searchKey(info.cycle)===searchKey(group.title)?undefined:info.cycle,popularity:info.popularity})
   else if(named)book.seriesTitle=row.title
   result.push(book)
 }
 return result
}
export function rutorProvider({request=read}={}){
 const released=new Map()
 const metadata=new Map()
 const collections=new Map()
 let retained=0
 async function load(row,signal){
   const cached=metadata.get(row.hash)
   if(cached?.until>Date.now())return cached.torrent
   if(cached){retained-=cached.size;metadata.delete(row.hash)}
   const data=await request(base+row.id,MAX_TORRENT,signal)
   const torrent=verifyTorrent(data,row.hash)
   // Cache only manifests, capped by their encoded size. Copying the book
   // itself is deferred until the reader taps the download button.
   while(retained+data.length>12*1024*1024||metadata.size>=180){
     const first=metadata.keys().next().value
     retained-=metadata.get(first).size;metadata.delete(first)
   }
   retained+=data.length
   metadata.set(row.hash,{torrent,size:data.length,until:Date.now()+1800000})
   return torrent
 }
 return {
   id:'rutor',label:'RuTor · книги',torrent:true,deferCorrection:true,authorSearch:true,scoped:true,timeout:22000,
   async search(q,signal,lang='ru',getTitles,meta={}){
     if(!['ru','all'].includes(lang)||q.length<3||!/[a-zа-яё]/i.test(q)&&!/^[0-9]{3,6}$/.test(q))return []
     const scope=meta.context||{}
     async function lookup(term){
       const label=term.replace(/[^\p{L}\p{N} .-]/gu,' ').replace(/\s+/g,' ').trim()
       if(!label||/^[.\s-]+$/.test(label))return []
       const key=label.toLowerCase()
       const cached=collections.get(key)
       if(cached?.until>Date.now())return cached.rows
       const html=(await request(category+encodeURIComponent(label),1500000,signal)).toString()
       const rows=trackerResults(html,term)
       if(rows.some(r=>r.collection)){
         if(collections.size>=80)collections.delete(collections.keys().next().value)
         collections.set(key,{rows:rows.slice(0,12),until:Date.now()+600000})
       }
       return rows
     }
     let rows=[]
     if(scope.series?.shared){
       try{
         rows=(await lookup(scope.series.title)).filter(r=>r.collection&&belongsTo(r,scope.series)).slice(0,2)
       }catch{signal?.throwIfAborted()}
     }
     if(!rows.length)rows=(await lookup(q)).slice(0,2)
     if(!rows.length&&scope.series&&!scope.series.shared&&searchKey(q)!==searchKey(scope.series.title)){
       try{rows=(await lookup(scope.series.title)).filter(r=>r.collection&&belongsTo(r,scope.series)).slice(0,2)}
       catch{signal?.throwIfAborted()}
     }
     let titles=[]
     if(getTitles&&!rows.some(row=>!row.collection&&norm(row.title)===norm(q)||row.collection&&belongsTo(row,scope.series))){
       titles=await getTitles()
       // A live catalogue can supply a dotted or transliterated cycle title
       // even when this series is absent from the bundled autocomplete list.
       const key=roman(searchKey(q))
       const cycle=key.length>=4&&(meta.cycles||[]).flatMap(c=>c.titles).find(t=>
         t.length<=100&&t.toLowerCase()!==q.toLowerCase()&&roman(searchKey(t))===key)
       const name=cycle||(!scope.series?.shared&&scope.series?.author)||relatedAuthor(q,titles)
       if(name){
         try{
           const other=await lookup(name)
           const added=other.filter(item=>item.collection||matches(item.title,q)).filter(item=>!rows.some(o=>o.hash===item.hash))
           rows=[...rows,...added].slice(0,3)
         }catch(e){if(!rows.length)throw e}
       }
     }
     const result=[]
     let failures=0
     async function check(row){
       signal?.throwIfAborted()
       try{
         const torrent=await load(row,timed(signal,10000))
         const books=releaseBooks(row,torrent,q,titles,scope)
         for(const book of books.slice(0,500)){
           const key=book.readUrl.split('/').slice(4).join('/')
           if(!released.has(key)&&released.size>=3500)released.delete(released.keys().next().value)
           released.set(key,{row,until:Date.now()+3600000})
           result.push(book)
         }
         return result.length>=12||books.some(b=>norm(b.title)===norm(q))
       }catch{failures++}
     }
     for(const row of rows)if(await check(row))break
     const series=scope.series
     const matched=new Set(result.map(book=>book.workId).filter(Boolean))
     // Individual volumes can be absent from the release named after the
     // cycle but present in that author's own collection.
     const incomplete=scope.volume?!result.length:series&&matched.size<Math.min(12,series.volumes.length)
     if(series&&!series.shared&&incomplete&&rows.some(r=>belongsTo(r,series))&&
        !rows.some(r=>r.collection&&byWriter(r,series)&&!belongsTo(r,series))){
       try{
         const additional=(await lookup(series.author)).find(r=>r.collection&&byWriter(r,series)&&!rows.some(v=>v.hash===r.hash))
         if(additional){rows.push(additional);await check(additional)}
       }catch{signal?.throwIfAborted()}
     }
     if(!result.length&&scope.series?.shared&&searchKey(scope.series.title)!==searchKey(q)){
       const direct=(await lookup(q)).filter(r=>!rows.some(v=>v.hash===r.hash)).slice(0,2)
       rows.push(...direct)
       for(const row of direct)if(await check(row))break
     }
     if(failures&&failures===rows.length)throw Error('Не удалось проверить раздачи.')
     return result.sort((a,b)=>Number(norm(b.title)===norm(q))-Number(norm(a.title)===norm(q))||
       (b.popularity||0)-(a.popularity||0)||a.title.localeCompare(b.title,'ru',{numeric:true})).slice(0,500)
   },
   async download(key,signal,allowPeers){
     const offered=released.get(key)
     if(!offered||offered.until<Date.now())throw Object.assign(Error('Для проверки раздачи обновите поиск.'),{code:'EXPIRED_EDITION'})
     const torrent=await load(offered.row,signal)
     const index=Number(key.split('/')[1].split('-')[0])
     return fetchSelected(torrent,index,signal,allowPeers)
   }
 }
}
export const rutor=rutorProvider()
