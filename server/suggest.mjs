import {oneEdit,searchKey,wordScore,meaningful,coverage,switched} from '../web/lib/search-text.js'
const words=value=>value.match(/[а-яёa-z0-9]+/giu)||[]
const plain=word=>word.toLowerCase().replaceAll('ё','е')
// For an unfamiliar single word use the catalogue's prefix results as
// spelling evidence. Do not guess from an ambiguous pair or a number.
function singleWord(term,books){
 if(!/^[а-я]{5,}$/u.test(term))return
 const options=new Map()
 for(const book of books){
   const tokens=words(book.title)
   for(const word of tokens){
     const key=plain(word)
     if(key===term)return
     if(!oneEdit(term,key))continue
     const score=(tokens.length===1?4:1)+Math.min(4,Math.log10(1+(book.popularity||0)))
     const row=options.get(key)||{value:word,score:0}
     row.score=Math.max(row.score,score)
     options.set(key,row)
   }
 }
 const [best,next]=[...options.values()].sort((a,b)=>b.score-a.score)
 if(best&&(!next||best.score>next.score*2))return best.value
}
export function titleSuggestion(query,books){
 const terms=words(query).map(plain)
 if(terms.length===1)return singleWord(terms[0],books)
 if(terms.length<2||terms.length>9)return
 const suggestions=new Map()
 for(const b of books){
   const source=words(b.title),match=source.map(plain)
   for(let start=0;start<=match.length-terms.length;start++){
     const part=match.slice(start,start+terms.length)
     const misses=terms.map((w,i)=>w===part[i]?-1:i).filter(i=>i!==-1)
     if(!misses.length)return
     if(misses.length!==1)continue
     const pos=misses[0]
     if(!oneEdit(terms[pos],part[pos])||!terms.some((w,i)=>i!==pos&&w.length>=4))continue
     const key=part.join(' ')
     const entry=suggestions.get(key)||{value:source.slice(start,start+terms.length).join(' '),count:0}
     entry.count++
     suggestions.set(key,entry)
   }
 }
 const [best,second]=[...suggestions.values()].sort((a,b)=>b.count-a.count)
 if(best&&(!second||best.count>second.count*2))return best.value
}
function contextualTitle(query,books){
 const terms=meaningful(query)
 if(terms.length<2||terms.length>7||terms.some(t=>/^\d+$/.test(t)))return
 const titles=new Map()
 for(const b of books){
   if(!b.title||b.title.length>100)continue
   const name=searchKey(b.title),title=name.split(' '),author=searchKey(b.author).split(' ')
   if(!terms.some(t=>t.length>=4&&title.some(w=>wordScore(t,w)>=8)))continue
   if(!coverage(terms,[...title,...author]))continue
   if(!terms.some(t=>author.includes(t))&&!terms.every(t=>title.some(w=>wordScore(t,w)>=6)))continue
   titles.set(name,b.title)
 }
 if(titles.size===1&&!titles.has(searchKey(query)))return [...titles.values()][0]
}
export async function correctedTitle(query,lang,lookup){
 if(!['ru','all'].includes(lang))return
 if(!/[а-яё]/i.test(query)){
   const restored=switched(query)
   if(lang!=='ru'||restored.length<5||/\d/.test(query))return
   const alt=await lookup(restored)
   return alt.books.find(b=>searchKey(b.title)===searchKey(restored))?.title
 }
 const candidates=[...new Set(words(query).filter(w=>/^[а-яё]{4,}$/i.test(w)))].sort((a,b)=>b.length-a.length)
 const single=words(query).length===1&&candidates[0]?.length>=5
 if(!single&&candidates.length<2)return
 const direct=await lookup(query)
 if(!direct.ok)return
 if(direct.books.length){
   // A query containing the writer can already return the right book
   // from a catalogue, even when the file indexes require only the title.
   const credited=single?[]:direct.books.filter(b=>termsIncludeWriter(query,b))
   if(credited.length)return contextualTitle(query,credited)
   return
 }
 if(single){
   const prefix=candidates[0].slice(0,Math.min(5,candidates[0].length-2))
   return titleSuggestion(query,(await lookup(prefix)).books)
 }
 for(const term of candidates.slice(0,2)){
   const partial=await lookup(term)
   const suggested=titleSuggestion(query,partial.books)||contextualTitle(query,partial.books)
   if(suggested)return suggested
 }
}

function termsIncludeWriter(query,book){
 const names=searchKey(book.author).split(' ')
 const title=searchKey(book.title).split(' ')
 return meaningful(query).some(t=>t.length>=4&&!title.includes(t)&&names.includes(t))
}
