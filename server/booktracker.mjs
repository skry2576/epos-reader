import {catalog,findRows,searchable} from './index-cache.mjs'
import {boundedFetch,timed} from './network.mjs'
import {withMagnet} from './peers.mjs'
import {releaseTitle,torrentBook,uniqueFiles,fetchSelected,plain} from './tracked-books.mjs'

// Preserve the live authors feed and its original numeric edition keys.
// Additional catalogue sections use the same verified forum attachment.
const site='https://booktracker.org'
const forum=site+'/viewforum.php?f=1632'
async function html(url,signal){
 const b=await boundedFetch(url,950000,{signal:timed(signal,8000)})
 return new TextDecoder(/1251/i.test(b.subarray(0,2500).toString('latin1'))?'windows-1251':'utf-8').decode(b)
}
export function authorRows(page){
 if(!/<title>Книги \(Авторские раздачи\)/i.test(page))throw Error('Раздел временно недоступен.')
 const rows=[]
 for(const [text] of page.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)){
   const hit=text.match(/href="\.\/viewtopic\.php\?t=(\d{1,9})" class="torTopic"><b>([\s\S]*?)<\/b>/i)
   if(!hit)continue
   const info=releaseTitle(hit[2])
   const seeders=Number(text.match(/class="seedmed"[^>]*>\s*<b>(\d+)/i)?.[1]||0)
   const fmt=hit[2].match(/\b(EPUB|FB2|TXT|DOCX|PDF|MOBI|DJVU|RTF|ODT)\b/i)?.[1]?.toLowerCase()
   if(!info||!fmt||/\b(?:eng|deu|ukr)\b|сборник|собрание|цикл|антология|книги\s+\d/i.test(hit[2]))continue
   rows.push({...info,topic:hit[1],source:'booktracker',url:site+'/viewtopic.php?t='+hit[1],seeders,format:fmt,language:'ru'})
 }
 return rows
}
const index=catalog('booktracker-authors-v1',async()=>{
 const first=await html(forum)
 const rows=authorRows(first)
 if(first.includes('viewforum.php?f=1632&amp;start=50'))rows.push(...authorRows(await html(forum+'&start=50')))
 return rows
},{ttl:60*60*1000,prepare:searchable})
export function authorMagnet(page,topic){
 const raw=page.match(/href="(magnet:\?[^"]{1,2000})"\s+class="magnet-link"\s+data-topic_id="(\d+)"/i)
 if(!raw||raw[2]!==topic)throw Error('Автор не опубликовал доступную magnet-ссылку.')
 const uri=new URL(plain(raw[1]))
 const hash=uri.searchParams.get('xt')?.match(/^urn:btih:([a-f\d]{40})$/i)?.[1]
 const trackers=uri.searchParams.getAll('tr').filter(url=>/^https?:\/\/bt\.booktracker\.(?:org|work)\/ann\?magnet$/.test(url))
 if(!hash||!trackers.length)throw Error('Не удалось проверить данные авторской раздачи.')
 return {hash,trackers}
}
export const booktracker={
 id:'booktracker',label:'Книжный трекер · авторы',torrent:true,warm:index,
 async search(q,signal,lang='ru'){
   if(!['ru','all'].includes(lang))return []
   const matches=findRows(await index(),q,lang)
   return matches.filter(r=>r.seeders>0).map(r=>torrentBook(r,r.topic,r.format))
 },
 async download(topic,signal,allowPeers){
   if(!allowPeers)throw Error('Для сети BitTorrent нужен локальный сервер читалки.')
   const row=(await index()).find(r=>r.topic===topic&&r.seeders>0)
   if(!row)throw Error('Сейчас книгу никто не раздаёт.')
   const {hash,trackers}=authorMagnet(await html(row.url,signal),topic)
   return withMagnet(hash,trackers,signal,torrent=>{
     const choices=uniqueFiles(torrent)
     if(choices.length!==1)throw Error('В раздаче не удалось однозначно определить книгу.')
     return fetchSelected(torrent,choices[0].index,signal,true)
   },{publicMagnet:true})
 }
}
