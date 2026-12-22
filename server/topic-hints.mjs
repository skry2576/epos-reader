import {boundedFetch} from './network.mjs'
import {coverage,meaningful,searchKey,wordScore} from '../web/lib/search-text.js'

// Only a deliberate descriptive query may trigger a full-text lookup. A
// snippet is used locally for relevance, never displayed, stored or used
// to construct a download. Suggestions have to exist in the book catalogue.
export function topicPhrase(raw,lang){
 if(!['ru','all'].includes(lang))return
 const query=searchKey(raw).match(/^(?:(?:пожалуйста|покажи|найди|найдите|хочу|почитать|прочитать|мне|ищу|посоветуй|подбери|книга|книги|книгу|книжки|книжку|серию|серия|цикл|романы|роман|фэнтези|фантастика) )*(?:про|о|об|где) (.+)$/u)?.[1]
 if(!query||query.length<4||query.length>90||!/[а-я]{3}/u.test(query))return
 const terms=meaningful(query)
 if(terms.length<=10&&terms.some(t=>t.length>=4))return query
}

const clean=s=>String(s||'').slice(0,2000).replace(/<[^>]*>|&[a-z0-9#]+;/gi,' ')
const bookPage=/\s*\((цикл(?: романов| книг)?|серия книг|серия романов|трилогия|роман(?:, [^)]+)?|книга|повесть|эпопея)\)$/iu
const kind=new Set(['cycle','epic','novel','story','novella','collection'])
export function topicCandidates(query,rows){
 const terms=meaningful(query).filter(t=>t.length>=3||/^\d+$/.test(t))
 const found=new Map()
 const pages=rows.slice(0,10).map(row=>({
   row,tokens:searchKey(clean(row?.title)+' '+clean(row?.snippet)).split(' ')
 }))
 for(const [i,{row,tokens}] of pages.entries()){
   const heading=row?.title
   if(typeof heading!=='string'||!heading||heading.length>150)continue
   // A characters page can name its parent series. Treat the quoted
   // name as a lead only, and require the catalogue to confirm a cycle.
   const parent=heading.match(/(?:серии книг|серии романов|цикла книг|цикла романов|цикла|серии) «([^»]{3,90})»/iu)?.[1]
   const label=parent?parent+' (цикл)':heading
   if(/^(список|премия|библиография|персонажи|категория|мемориальная) /iu.test(label))continue
   const suffix=label.match(bookPage)?.[1]
   const text=clean(row.snippet)
   if(!suffix&&(!/(?:цикл|серия книг|роман[а-я]*|трилоги[а-я]+|повест[а-я]+|книг[аиу])/iu.test(text)||/[()]/u.test(label)))continue
   const title=label.replace(bookPage,'').trim(),key=searchKey(title)
   if(title.length<3||title.length>100||key===searchKey(query))continue
   const hits=terms.filter(t=>tokens.some(w=>wordScore(t,w)>=8))
   if(!hits.some(t=>t.length>=4))continue
   const words=meaningful(title)
   const support=pages.filter((p,j)=>i!==j&&coverage(words,p.tokens)>=8&&
     terms.some(t=>p.tokens.some(w=>wordScore(t,w)>=8))).length
   const cycle=/цикл|серия|трилогия/iu.test(suffix||'')
   if(hits.length<Math.ceil(terms.length*.66)&&!(cycle&&support&&hits.length>=terms.length/2))continue
   if(!suffix&&!support&&(words.length<2||!/\s[—–-]\s(?:\S+\s){0,3}(?:роман|книга|повесть|цикл)/iu.test(text)))continue
   const score=hits.length*8-i+Math.min(support,5)*4+(cycle?18:suffix?10:0)
   if(!found.has(key)||found.get(key).score<score)found.set(key,{title,key,score,cycle})
 }
 return [...found.values()].sort((a,b)=>b.score-a.score)
}

async function pages(query,signal){
 const params=new URLSearchParams({action:'query',list:'search',format:'json',utf8:1,srnamespace:0,
   srprop:'snippet',srlimit:10,srsearch:query+' (роман OR цикл OR трилогия)'})
 const bytes=await boundedFetch('https://ru.wikipedia.org/w/api.php?'+params,280000,{signal})
 const result=JSON.parse(bytes.toString('utf8'))
 return Array.isArray(result?.query?.search)?result.query.search:[]
}

export async function topicHints(query,signal,lookup,search=pages){
 const options=topicCandidates(query,await search(query,signal)).slice(0,3)
 const hints=await Promise.all(options.map(async({title,key,cycle})=>{
   signal.throwIfAborted()
   const candidates=await lookup(title)
   const item=candidates.filter(c=>kind.has(c.kind)&&(!cycle||['cycle','epic'].includes(c.kind))&&c.titles.some(t=>searchKey(t)===key))
     .sort((a,b)=>(b.votes||0)-(a.votes||0))[0]
   if(!item)return
   return {title,query:title,subtitle:['cycle','epic'].includes(item.kind)?'Серия по теме':'Книга по теме'}
 }))
 return hints.filter(Boolean)
}
