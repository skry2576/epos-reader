import {offlineSeries} from '../data/series.js'
import {classics} from '../data/classics.js'
import {topics,writerAliases} from '../data/subjects.js'
import {cleanSearch,meaningful,searchKey,switched,wordScore} from './search-text.js'
import {seriesQuestion,inSeries,volumeHint} from './series-query.js'

const names=item=>[...new Set([item?.title,...(item?.aliases||[])].filter(Boolean))]
const split=text=>searchKey(text).split(' ').filter(Boolean)
const unique=words=>[...new Set(words)]
const ruName=s=>names(s).find(t=>/[а-яё]/i.test(t))||s.title
const topicTerms=new Map()
const entries=[]
const authors=new Map()
function authorEntry(author){
 const words=split(author)
 const key=words[0]+' '+words.at(-1)
 if(!authors.has(key)||authors.get(key).length>author.length)authors.set(key,author)
}
function add(item,type,series){
 const title=item.title?.trim()
 if(!title||title.length>100)return
 const author=item.author||series?.author||''
 const variants=names(item).flatMap(t=>t.split(/;\s*/)).filter(t=>t.length<=100)
 const keys=unique(variants.map(searchKey))
 const words=unique(keys.flatMap(t=>t.split(' ')))
 const credits=unique([author,...(series?.shared?[]:series?.authorAliases||[]),...(writerAliases[author]||[])].flatMap(split))
 const context=type==='series'?split(topics[item.id]):[...split(item.cycle),...names(series).flatMap(split)]
 return {title,type,author,series,item,keys,words,credits,context,
   weight:Math.min(6,Math.log2(1+(item.votes||item.popularity||0))/2)}
}

for(const series of offlineSeries){
 entries.push(add(series,'series',series))
 if(!series.shared)authorEntry(series.author)
 topicTerms.set(series.id,new Set(split(topics[series.id])))
 for(const volume of series.volumes){
   const entry=add(volume,'book',series)
   if(entry)entries.push(entry)
 }
}
const multiVolume=new Map()
for(const [title,author] of classics){
 entries.push(add({title,author},'book'))
 const full=title.match(/^(.+?)[., ]+том\s+\d+$/iu)?.[1]
 if(full){
   const key=author+'|'+full
   multiVolume.set(key,(multiVolume.get(key)||0)+1)
   if(multiVolume.get(key)===2)entries.push(add({title:full,author},'book'))
 }
 authorEntry(author)
}
for(const title of authors.values()){
 if(title.includes(',')||title.length>100)continue
 const family=title.split(' ').at(-1)
 entries.push(add({title,aliases:family.length>=4?[family]:[]},'author'))
}
function matching(entry,key,terms,scoreWord){
 const {keys,words,credits,context,type,weight}=entry
 const exact=keys.includes(key)
 if(exact)return {entry,score:130+weight+(type==='series'?5:0),exact,allTitle:true}
 let total=0,edits=0,titles=0,authors=0,topics=0
 for(const term of terms){
   const score=field=>{
     let max=0
     for(const word of field){
       const s=scoreWord(term,word)
       if(s===10)return s
       if(s>max)max=s
     }
     return max
   }
   const t=score(words),a=t===10?0:score(credits),c=t===10||a===10?0:score(context)
   const best=Math.max(t,a,c)
   if(!best||best===6&&++edits>(type==='series'&&terms.length>1?2:1))return
   if(best===t)titles++
   else if(best===a)authors++
   else topics++
   total+=best
 }
 // A bare name of a universe is not a title match for each of its books.
 if(!titles&&!authors&&type!=='series'&&!terms.some(t=>split(entry.item.cycle).some(w=>wordScore(t,w)>=8)))return
 const allTitle=titles===terms.length
 const begins=keys.some(k=>k.startsWith(key))
 const penalty=/(?:^|[., ]+)том\s+\d+/iu.test(entry.title)&&!terms.some(t=>/^\d+$/.test(t))?12:0
 const score=total/terms.length*6+(allTitle?24:titles?14:authors?7:type==='series'?10:0)+
   (begins?13:0)+(type==='series'||type==='author'?8:0)+weight-penalty
 return {entry,score,allTitle,titles,authors,topics,edits,begins}
}
function hits(key,rows=entries){
 const terms=unique(meaningful(key))
 if(!terms.length||terms.length>12||key.length<2)return []
 const cache=new Map(terms.map(t=>[t,new Map()]))
 const scoreWord=(t,w)=>{
   const memo=cache.get(t)
   if(!memo.has(w))memo.set(w,t.length===2&&w.startsWith(t)&&!/^\d/.test(t)?7:wordScore(t,w))
   return memo.get(w)
 }
 const out=[]
 for(const entry of rows){
   const hit=matching(entry,key,terms,scoreWord)
   if(hit)out.push(hit)
 }
 return out.sort((a,b)=>b.score-a.score||a.entry.title.length-b.entry.title.length)
}
const contextual=(key,lang)=>['ru','all'].includes(lang)&&key.length>=2&&key.length<=100
function asSuggestion(hit){
 const {title,author,type,series}=hit.entry
 return {title,subtitle:type==='series'?'Серия':type==='author'?'Автор':author,query:title,seriesId:series?.id,type}
}

// Device-only matches and live catalogue hits never enter the common index.
export function resultHints(query,books,limit=3){
 const rows=[]
 for(const book of books){
   if(typeof book.title!=='string'||typeof book.author!=='string')continue
   const row=add(book,'book',{title:'',author:book.author})
   if(row)rows.push(row)
   if(rows.length>=1000)break
 }
 const found=hits(searchKey(query),rows)
 return found.filter(m=>!m.exact).slice(0,limit).map(asSuggestion)
}

export function discover(query,lang='ru'){
 const raw=query.trim()
 const base={term:raw,hints:[]}
 if(!contextual(raw,lang))return base
 const text=cleanSearch(raw), original=searchKey(text)
 if(original.length<2)return base
 let key=original
 let results=hits(key)
 if(!results.length&&switched(text)){
   const other=searchKey(switched(text))
   const swapped=hits(other)
   if(swapped[0]?.allTitle){results=swapped;key=other}
 }
 const plan={term:text,hints:[],...(text!==raw?{corrected:text}:{})}
 const seen=new Set()
 for(const hit of results){
   const {entry}=hit
   const name=searchKey(entry.title)
   if(seen.has(name)||name===original&&hit.exact)continue
   seen.add(name)
   plan.hints.push(asSuggestion(hit))
   if(plan.hints.length===4)break
 }
 const terms=meaningful(key)
 const request=seriesQuestion(text)
 if(request.part||terms.length>=2){
   const matches=offlineSeries.map(series=>inSeries(request,series))
     .filter(p=>p&&(request.part||!p.series.shared&&(p.volume||p.focus)))
     .sort((a,b)=>b.score-a.score)
   const [first,other]=matches
   if(first&&(!other||first.score-other.score>=3)){
     const hints=first.volume?[volumeHint(first.series,first.volume)]:first.hints
     return {...plan,...first,hints:hints||plan.hints}
   }
 }
 for(const series of offlineSeries){
   const alias=names(series).map(meaningful).find(words=>words.length>0&&words.every(w=>terms.some(t=>wordScore(t,w)>=8&&t.length>=Math.min(4,w.length))))
   const focus=terms.filter(t=>!alias?.some(w=>wordScore(t,w)>=8))
   const tags=topicTerms.get(series.id)
   const thematic=focus.length&&focus.every(t=>[...tags].some(w=>wordScore(t,w)>=8))&&
     (alias||focus.length>=2||/(?:^|\s)(?:про|об?)\s/iu.test(raw))
   const scope=series.shared&&alias||thematic
   const number=terms.find(t=>/^[1-9]\d?$/.test(t))
   const shortName=number&&terms.length===2&&terms.some(t=>t.length>=5&&split(series.title).includes(t))
   const part=!series.shared&&number&&(alias&&focus.length===1||shortName)&&series.volumes[Number(number)-1]
   if(part||scope){
     plan.series=series
     plan.term=part?part.title:ruName(series)
     if(part)plan.volume=part
     else if(focus.length&&!thematic){
       plan.focus=focus.join(' ')
       // Keep the typed author or title for the other catalogues. Only the
       // collection provider needs the parent name as a separate lookup.
       plan.term=plan.focus
       const volume=series.volumes.find(v=>names(v).some(n=>searchKey(n)===plan.focus))
       if(volume)plan.volume=volume
     }
     plan.theme=Boolean(thematic)
     if(part||!plan.focus){
       const volumes=part?[part]:[...series.volumes].sort((a,b)=>(b.votes||0)-(a.votes||0))
       const head=key!==searchKey(series.title)&&!part?[asSuggestion({entry:{title:series.title,type:'series',series}})]:[]
       plan.hints=[...head,...volumes.slice(0,3).map(v=>asSuggestion({entry:{title:v.title,type:'book',series,author:v.author||series.author}}))]
     }
     if(!plan.focus&&(searchKey(plan.term)!==original||text!==raw))plan.corrected=plan.term
     else delete plan.corrected
     return plan
   }
 }
 if(!results.length)return plan
 const top=results[0],{entry,exact,allTitle,titles,authors,edits,begins}=top
 const {series,type,item}=entry
 const seriesWords=names(series).map(split)
 const alias=seriesWords.find(words=>words.length&&words.every(w=>terms.some(t=>wordScore(t,w)>=8)))
 const focus=alias?terms.filter(t=>!alias.some(w=>wordScore(t,w)>=8)):[]
 const isTheme=type==='series'&&!titles&&!authors&&!exact&&terms.some(t=>t.length>=4)
 const prefix=begins&&key.length>=4&&key.length*2>=entry.keys[0].length
 const uniqueHit=results.length===1||top.score-results[1].score>=7
 const full=entry.keys.some(k=>{
   const words=meaningful(k)
   return words.length===terms.length&&words.every(w=>terms.some(t=>wordScore(t,w)>0))
 })
 const first=terms.find(w=>entry.words.includes(w))
 const leading=!!authors&&first&&entry.keys.some(k=>k.startsWith(first+' '))&&
   !results.slice(1).some(m=>m.score>=top.score-6&&m.entry.keys.some(k=>k.startsWith(first+' ')))
 const confident=exact||allTitle&&key.length>=4&&(full&&(!edits||uniqueHit||type==='series')||prefix&&uniqueHit)
   ||!!titles&&terms.length>1&&(!!alias||uniqueHit||leading)
 if(type==='author'&&confident){
   plan.term=terms.length===1?item.title.split(' ').at(-1):item.title
 }else if(type==='series'&&(confident||isTheme&&uniqueHit)){
   const name=names(series).find(n=>/[а-яё]/i.test(n)&&meaningful(n).length===terms.length&&meaningful(n).every(w=>terms.some(t=>wordScore(t,w)>=6)))||ruName(series)
   plan.term=name
   plan.series=series
   plan.theme=isTheme
 }else if(type==='book'&&confident){
   plan.term=item.title
   if(series)plan.volume=item
   plan.series=series
   // Retain context for compound searches such as "series + partial title".
   if(focus.length&&!exact)plan.focus=focus.join(' ')
 }else if(series?.shared&&(alias||authors||entry.item.cycle&&terms.every(t=>split(entry.item.cycle).some(w=>wordScore(t,w)>=8)))){
   plan.series=series
   plan.term=text
   plan.focus=focus.join(' ')||key
 }
 if(plan.series?.shared&&!plan.volume&&alias&&focus.length){
   const words=topicTerms.get(series.id)
   if(!focus.every(w=>words.has(w)))plan.focus=focus.join(' ')
 }
 if(plan.series&&!plan.focus&&!plan.volume){
   const more=plan.series.volumes.slice().sort((a,b)=>(b.votes||0)-(a.votes||0))
   for(const v of more){
     if(plan.hints.length>=4)break
     if(!seen.has(searchKey(v.title)))plan.hints.push({title:v.title,query:v.title,subtitle:v.author||series.author,type:'book',seriesId:series.id})
   }
 }
 if(!plan.focus&&(searchKey(plan.term)!==original||text!==raw))plan.corrected=plan.term
 return plan
}
