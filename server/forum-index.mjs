import {boundedFetch,timed} from './network.mjs'
import {plain,hasBook} from './tracked-books.mjs'

// Public book listing pages only. No account, RSS, search-form automation,
// private file lists or direct forum download scripts.
export const forums={
 nnm:{label:'NNM-Club',base:'https://nnmclub.to/forum/',encoding:'windows-1251',delay:3100,
   sections:[451,1153,449,453,1063,452,455,1347,931,1152,957,
     444,1174,558,1173,1176,557,447,755,442,441,443,1199,815,1170,483,445,817,818,1172,933,816]},
 ddgroup:{label:'DDGroupClub',base:'https://ddgroupclub.win/',encoding:'utf-8',delay:2200,
   sections:[487,489,491,490,488,492,493,629,496,495,494,628,
     474,475,478,477,476,471,480,485,473,557,556,555,551,558,552,550,549]},
 booktracker:{label:'Книжный трекер',base:'https://booktracker.org/',encoding:'utf-8',delay:2100,
   sections:[1632,281,282,289,288,280,623,1820,1284,611,610,612,613,609,723,1122,
     1895,444,443,1896,1324,1314,440,1843,439,445,1885,442,441,1123,437,438,1315,435,1880,
     927,928,926,929,1121,290,1111,726,283,286,552,284,1847,
     1839,1840,1841,1842,1295,1283,1281,1285,1286,1287,1288,1298,1294,688,689,794,796,
     1318,1319,307,1322,308,1118,1119,1070,510,883,509,508,507,881,1787,
     548,544,1050,547,580,682,739,738,1790,1797,1792,754,753,341,630]}
}

export function pageURL(source,section,start=0){
 const forum=forums[source]
 if(!forum?.sections?.includes(section)||!Number.isSafeInteger(start)||start%50||start<0||start>50000)throw Error('Неизвестный раздел книг.')
 return forum.base+'viewforum.php?f='+section+(start?'&start='+start:'')
}
export function topicURL(source,topic){
 if(!forums[source]?.base||!/^[1-9]\d{0,8}$/.test(topic))throw Error('Неизвестная раздача.')
 return forums[source].base+'viewtopic.php?t='+topic
}
export async function forumHTML(source,url,signal){
 const site=forums[source]
 if(!site?.base||!url.startsWith(site.base))throw Error('Неизвестный каталог.')
 const b=await boundedFetch(url,1_800_000,{signal:timed(signal,12500)})
 const tag=b.subarray(0,2700).toString('latin1').match(/(?:charset=["']?\s*)(windows-1251|utf-8)/i)?.[1]
 return new TextDecoder(tag||site.encoding).decode(b)
}

export function parseList(html,source,section,start=0){
 pageURL(source,section,start)
 const pageTitle=plain(html.match(/<title[^>]*>([\s\S]{1,650}?)<\/title>/i)?.[1])
 if(!pageTitle||!({nnm:/NNM-Club/i,ddgroup:/ddgroupclub/i,booktracker:/Книжный трекер/i})[source].test(pageTitle))
   throw Error('Не удалось проверить страницу каталога.')
 const rows=[]
 for(const [tr] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)){
   if(!tr.includes('seedmed'))continue
   const entry=tr.match(/<a\b[^>]*?href="(?:\.\/)?viewtopic\.php\?t=([1-9]\d{0,8})"[^>]*?class="(?:torTopic(?: [^"]*)?|topictitle)"[^>]*>([\s\S]{1,1700}?)<\/a>/i)
   if(!entry)continue
   const label=plain(entry[2])
   const seeders=Number(tr.match(/class="seedmed"[^>]*>\s*<b>\s*(\d{1,7})\s*<\/b>/i)?.[1])
   if(!seeders||!label||label.length>500||!hasBook(label)||!/[а-яё]{2}/i.test(label))continue
   const magnet=source==='ddgroup'?tr.match(/href="(magnet:\?xt=urn:btih:[a-f0-9]{40}(?:&[^"]{1,1700})?)"/i)?.[1]:undefined
   if(source==='ddgroup'&&!magnet)continue
   rows.push({topic:entry[1],label,seeders,section,start,...(magnet?{magnet}:{})})
 }
 const offsets=[...html.matchAll(/viewforum\.php\?f=(\d+)&(?:amp;)?start=(\d{1,6})/g)]
   .filter(m=>Number(m[1])===section).map(m=>Number(m[2]))
 if(!rows.length&&!/class="seedmed"|в этом разделе пока нет (?:сообщений|тем)|в этом форуме (?:пока )?нет (?:сообщений|тем)|there are no posts in this forum/i.test(html))throw Error('Раздел не вернул данные раздач.')
 return {rows,next:offsets.includes(start+50),last:Math.max(0,...offsets)}
}
export const readList=async(source,section,start,signal)=>parseList(await forumHTML(source,pageURL(source,section,start),signal),source,section,start)
