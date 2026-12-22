import {norm} from './ui.js'
import {writerAliases} from '../data/subjects.js'

export const titleKey=value=>norm(value||'').replace(/(\p{L})(\d)/gu,'$1 $2').replace(/(\d)(\p{L})/gu,'$1 $2')
export const namesOf=item=>[...new Set([item?.title,...(item?.aliases||[])].filter(Boolean).map(titleKey))]

export function sameAuthor(first,second){
 const a=titleKey(first),b=titleKey(second)
 if(!a||!b||a==='автор не указан'||b==='автор не указан')return false
 if(a===b)return true
 const x=a.split(' '),y=b.split(' ')
 if(x.length===1||y.length===1){
   const [short,long]=x.length===1?[x,y]:[y,x]
   return short[0].length>=3&&long.at(-1)===short[0]
 }
 const compatible=(a,b)=>a===b||((a.length===1||b.length===1)&&a[0]===b[0])
 // Same given name and two different surnames must never count as a match.
 return x.at(-1)===y.at(-1)&&compatible(x[0],y[0])||
   x.at(-1)===y[0]&&compatible(x[0],y[1])||
   y.at(-1)===x[0]&&compatible(x[1],y[0])||
   x[0]===y[0]&&compatible(x[1],y[1])&&(x[1].length===1||y[1].length===1)
}

// Score exact work names above broad series prefixes. Never infer a volume
// from a common prefix alone, or from the year embedded in a book title.
export function seriesForQuery(series,query){
 const key=titleKey(query).replace(/^(?:цикл|серия книг|серия) /,'')
 if(key.length<2)return
 const names=namesOf(series)
 const credit=[series.author,...(series.authorAliases||[])].filter(Boolean).map(titleKey)
 const exact=name=>name===key||credit.some(c=>key===name+' '+c||key===c+' '+name)
 const {matches,byTitle}=seriesIndex(series)
 const volume=byTitle.get(key)?.[0]||matches.find(v=>v.names.some(exact))
 if(volume)return {series,index:volume.index,score:100}
 if(names.some(exact))return {series,index:-1,score:95}
 if(key.length>=4&&names.some(name=>name.startsWith(key+' ')))return {series,index:-1,score:80}
 if(key.length<5)return
 const related=matches.filter(v=>v.names.some(n=>(' '+n+' ').includes(' '+key+' ')))
 if(related.length>1)return {series,index:-1,score:65}
 if(related.length===1&&key.split(' ').length>1)return {series,index:related[0].index,score:60}
}

const indexes=new WeakMap()
function seriesIndex(series){
 if(!indexes.has(series)){
   const byId=new Map(),byTitle=new Map()
   const matches=series.volumes.map((volume,index)=>{
     const entry={index,names:namesOf(volume)}
     byId.set(volume.id,index)
     for(const name of entry.names){
       if(!byTitle.has(name))byTitle.set(name,[])
       byTitle.get(name).push(entry)
     }
     return entry
   })
   indexes.set(series,{byId,byTitle,matches})
 }
 return indexes.get(series)
}
export function volumeIndex(series,book){
 if(!book)return -1
 const {byId,byTitle}=seriesIndex(series)
 if(byId.has(book.id))return byId.get(book.id)
 if(book.seriesId===series.id&&byId.has(book.workId))return byId.get(book.workId)
 const title=titleKey(book.title)
 const candidates=byTitle.get(title)
 if(!candidates)return -1
 if(series.shared)return candidates.find(({index})=>{
   const {author}=series.volumes[index]
   return [author,...(writerAliases[author]||[])].some(a=>sameAuthor(a,book.author))
 })?.index??-1
 if(![series.author,...(series.authorAliases||[])].some(credit=>sameAuthor(credit,book.author)))return -1
 return candidates[0].index
}

export function bookCount(count){
 const last=count%10
 const word=count%100>=11&&count%100<=14?'книг':last===1?'книга':last>=2&&last<=4?'книги':'книг'
 return count+' '+word
}
