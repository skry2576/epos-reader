import {cleanSearch,coverage,meaningful,searchKey,switched,wordScore} from './search-text.js'
import {writerAliases} from '../data/subjects.js'

const ordinal=/^(?:книг[ауи]|том|часть|выпуск|тома|книгу|части|book|volume|vol)$/iu
const position=/^[1-9]\d?$/
const ordinals=['перв','втор','трет','четверт','пят','шест','седьм','восьм','девят','десят']
const names=o=>[o.title,...(o.aliases||[])].filter(Boolean)
const keyWords=text=>meaningful(text).filter(w=>w!=='автор')
const split=value=>searchKey(value).split(' ').filter(Boolean)
const exactNumber=word=>position.test(word)?Number(word):
  ordinals.indexOf(word.replace(/(?:ая|ой|ый|ую|ий|ья|ью)$/u,''))+1

// Only short, standalone numbers and explicit ordinal words are volume
// requests. A year, ISBN or a digit in a title is never a fuzzy match.
export function seriesQuestion(input){
 const text=cleanSearch(input)
 const words=split(text.replace(/(\d+)[-‑]?(?:ая|я|ую|й|ый|ой)(?=\s|$)/giu,'$1'))
 let part=0
 for(let i=0;i<words.length;i++){
   if(!ordinal.test(words[i]))continue
   const right=exactNumber(words[i+1]||''),left=exactNumber(words[i-1]||'')
   if(!right&&!left)continue
   part=right||left
   words.splice(right?i:i-1,2)
   break
 }
 if(!part&&words.length>=2&&position.test(words.at(-1)))part=Number(words.pop())
 if(part&&/^(цикла|серии|из)$/u.test(words[0])){
   if(words[0]==='из')words.shift()
   if(/^(цикла|серии)$/u.test(words[0]))words.shift()
 }
 const stem=words.join(' ')
 return {text,part,stem,terms:keyWords(stem)}
}

// Account for each token only once. Keep a series title separate from
// the title fragment, subcycle or author's name that narrows the search.
export function matchHeading(request,labels){
 const {terms,part}=request
 if(!terms.length||terms.length>14)return
 let best
 for(const label of labels){
   if(!label||label.length>140)continue
   const words=keyWords(label)
   if(!words.length||words.length>terms.length)continue
   for(let i=0;i<=terms.length-words.length;i++){
     let score=0,edits=0
     for(let j=0;j<words.length;j++){
       const t=terms[i+j],w=words[j],n=wordScore(t,w)
       if(!n||n<10&&t.length<Math.min(w.length,4)||n===6&&(++edits>1||words.length===1&&w.length<6)){
         score=0
         break
       }
       score+=n
     }
     if(!score)continue
     const rest=terms.slice(0,i).concat(terms.slice(i+words.length))
     if(rest.length&&words.length===1&&(words[0].length<4||/^\d+$/.test(words[0])))continue
     if(words.length===1&&score<9&&words[0].length>terms[i].length*1.7)continue
     const quality=score/words.length
     if(quality<7&&words.length>1||part&&quality<8&&words.length===1)continue
     const value=quality*6+Math.min(5,words.length)*7+(rest.length?0:22)
     if(!best||value>best.score)best={label,score:value,rest,quality}
   }
 }
 return best
}

const indexes=new WeakMap()
function works(series){
 if(!indexes.has(series)){
   indexes.set(series,series.volumes.map(v=>{
     const author=v.author||series.author
     const namesByTitle=names(v)
     const labels=namesByTitle.flatMap(split)
     const fields=[author,v.cycle,...(writerAliases[author]||[])]
     return {v,labels,all:labels.concat(fields.flatMap(split)),keys:namesByTitle.map(searchKey)}
   }))
 }
 return indexes.get(series)
}

// The same selector runs on cached metadata in the reader and on newly
// found catalogues on the server. It carries facts only, never file links.
export function inSeries(request,series,match=matchHeading(request,names(series))){
 if(!match||!series.volumes?.length)return
 const {part,text}=request
 const credits=series.shared?[]:[series.author,...(series.authorAliases||[])].flatMap(split)
 const rest=match.rest.filter(t=>!credits.some(w=>t.length>=3&&wordScore(t,w)>=9))
 const result={series,term:series.title,score:match.score}
 if(part){
   if(series.shared||rest.length||!series.volumes[part-1])return
   result.volume=series.volumes[part-1]
 }else if(rest.length){
   const focus=rest.join(' ')
   const hits=works(series).filter(x=>coverage(rest,x.all))
   const exact=hits.filter(x=>x.keys.includes(focus))
   const selected=exact.length===1?exact[0]:hits.length===1?hits[0]:undefined
   if(!hits.length)return
   if(selected&&rest.some(t=>t.length>=3&&selected.labels.some(w=>wordScore(t,w)>0))){
     result.volume=selected.v
   }else{
     result.term=focus
     result.focus=focus
     result.hints=hits.slice(0,3).map(x=>volumeHint(series,x.v))
   }
   result.score+=8
 }
 if(result.volume)result.term=result.volume.title
 if(!result.term||result.term.length>100)return
 if(!result.focus&&searchKey(result.term)!==searchKey(text))result.corrected=result.term
 return result
}
// A volume can have precisely the name of the entire cycle. Keep the
// requested position when a reader deliberately selects that book.
export function volumeQuery(series,v){
 const key=searchKey(v.title)
 if(!series.shared&&names(series).some(s=>searchKey(s)===key)){
   const n=series.volumes.indexOf(v)+1
   if(n&&n<=99&&(series.title+' '+n).length<=100)return series.title+' '+n
 }
 return v.title
}
export const volumeHint=(series,v)=>({title:v.title,query:volumeQuery(series,v),subtitle:v.author||series.author,seriesId:series.id,type:'book'})

export function matchingHints(query,series,limit=3){
 const terms=meaningful(query)
 if(!terms.length||query.length<3||terms.length>9)return []
 const hints=[]
 if(names(series).some(name=>coverage(terms,split(name))>=8)){
   hints.push({title:series.title,query:series.title,subtitle:'Серия'})
 }
 for(const row of works(series)){
   if(hints.length>=limit)break
   if(coverage(terms,row.all)>=8&&terms.some(t=>row.labels.some(w=>wordScore(t,w)>=8)))hints.push(volumeHint(series,row.v))
 }
 return hints
}

export function seriesContext(input,series){
 const request=seriesQuestion(input)
 const hit=inSeries(request,series)
 if(hit)return hit
 const translated=switched(input)
 if(translated){
   const viaLayout=inSeries(seriesQuestion(translated),series)
   if(viaLayout)return {...viaLayout,corrected:viaLayout.term}
 }
}
