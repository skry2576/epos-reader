import {inSeries,seriesQuestion,matchHeading} from '../web/lib/series-query.js'
import {cleanSearch,searchKey,switched,wordScore} from '../web/lib/search-text.js'
import {correctedTitle} from './suggest.mjs'

const isCycle=seed=>seed.kind==='cycle'||seed.kind==='epic'
const cleanTitles=seed=>seed.titles.flatMap(name=>name.split(/;\s*/)).filter(t=>t&&t.length<=100)
const similar=(a,b)=>a.id!==b.id&&a.score-b.score<3
const probes=request=>{
 const words=request.stem.split(' ')
 const terms=[...request.terms].filter(w=>w.length>=4&&!/\d/.test(w))
 if(words.length>=3){
   const head=words.slice(0,-1).join(' '),tail=words.slice(1).join(' ')
   return [head,tail,words.slice(0,2).join(' '),words.length>3?words.slice(1,-1).join(' '):words[0],words.at(-1)]
 }
 if(words.length===2)return terms.sort((a,b)=>b.length-a.length)
 if(terms[0]?.length>=5)return [terms[0].slice(0,Math.min(5,terms[0].length-2))]
 return []
}

// Seed a scoped search from a live catalogue. A plausible heading alone
// is insufficient: validate the author, ordinal or title against its books.
export async function catalogContext(input,lang,lookup,load,signal){
 if(!['ru','all'].includes(lang)||input.length<3||!/\p{L}/u.test(input))return
 const request=seriesQuestion(input)
 if(!request.stem||request.terms.length>12)return
 const cache=new Map()
 const missing={ok:false,books:[],candidates:[]}
 async function fetchTerm(term){
   signal.throwIfAborted()
   if(!term||term.length<3||term.length>100)return missing
   const key=term.toLowerCase()
   if(!cache.has(key)){
     if(cache.size>=5)return missing
     cache.set(key,lookup(term))
   }
   return cache.get(key)
 }
 const candidates=new Map(),attempted=new Set(),hints=[]
 function score(packet,query){
   for(const seed of packet.candidates||[]){
     if(!isCycle(seed)||attempted.has(seed.id))continue
     const match=matchHeading(query,cleanTitles(seed))
     if(!match)continue
     const credit=searchKey(seed.author).split(' ')
     const author=match.rest.length&&match.rest.every(t=>credit.some(w=>wordScore(t,w)>=9))
     const value=match.score+Math.min(12,Math.log10(1+Math.max(0,seed.votes||0))*3)+(author?17:0)
     if((candidates.get(seed.id)?.score||0)<value)candidates.set(seed.id,{id:seed.id,seed,query,match,score:value})
   }
 }
 async function select(){
   const list=[...candidates.values()].sort((a,b)=>b.score-a.score)
   for(const [i,hit] of list.entries()){
     if(attempted.size>=2||list[i+1]&&similar(hit,list[i+1]))break
     candidates.delete(hit.id)
     attempted.add(hit.id)
     const series=await load(hit.seed,hit.match.label)
     signal.throwIfAborted()
     if(!series||series.id!=='fl-'+hit.id)continue
     const plan=inSeries(hit.query,series,hit.match)
     if(!plan){
       if(!request.part&&hit.match.rest.length&&hit.match.quality>=9&&
          !hit.match.rest.some(t=>/\d/.test(t))&&hit.match.label.split(' ').length>=2){
         hints.push({title:series.title,query:series.title,subtitle:'Серия по теме'})
       }
       continue
     }
     if(!plan.focus&&searchKey(plan.term)!==searchKey(input))plan.corrected=plan.term
     return plan
   }
 }
 const primary=request.part?request.stem:request.text
 const direct=await fetchTerm(primary)
 if(!direct.ok)return
 score(direct,request)
 // Some spin-offs use "series: book" as their own name. With an
 // unpunctuated query, prefer a verified volume of the dominant series.
 const compound=[...candidates.values()].find(c=>!c.match.rest.length&&c.match.label.includes(':'))
 if(compound&&!request.part&&!input.includes(':')&&request.terms.length>=3){
   const parent=compound.match.label.split(':')[0].trim()
   if(parent.length>=5){
     score(await fetchTerm(parent),request)
     const primary=[...candidates.values()].find(c=>c.match.rest.length&&
       searchKey(c.match.label)===searchKey(parent)&&c.seed.votes>Math.max(20,compound.seed.votes*5))
     if(primary){
       candidates.delete(primary.id)
       attempted.add(primary.id)
       const group=await load(primary.seed,primary.match.label)
       const match=group&&inSeries(request,group,primary.match)
       if(match?.volume)return match
     }
   }
 }
 const first=await select()
 if(first)return first
 const key=searchKey(request.text)
 const exact=!request.part&&direct.books.some(b=>searchKey(b.title)===key)
 if(exact)return
 if(!request.part&&direct.books.length){
   const title=await correctedTitle(request.text,lang,fetchTerm)
   if(title&&title.length<=100&&searchKey(title)!==key)return {term:title,corrected:title}
 }
 // A wrong layout is a hypothesis, not an instruction to translate all
 // Latin names. Use it only after a catalogue match.
 const layout=lang==='ru'&&switched(request.stem)
 const probe=layout&&!direct.books.length&&layout.length>=4?seriesQuestion(layout):undefined
 if(probe){
   probe.part=request.part
   score(await fetchTerm(probe.stem),probe)
   const restored=await select()
   if(restored)return restored
 }
 if(!direct.books.length||request.part||request.terms.length>=2&&!direct.books.some(b=>searchKey(b.title).includes(key))){
   const tests=[...new Set(probes(request))].filter(t=>t.length>=3&&t!==primary)
   for(let i=0;i<tests.length&&cache.size<5;i+=2){
     const values=await Promise.all(tests.slice(i,i+2).map(fetchTerm))
     for(const answer of values)score(answer,request)
     const found=await select()
     if(found)return found
   }
 }
 if(request.part)return
 const corrected=await correctedTitle(request.text,lang,async term=>{
   const packet=await fetchTerm(term)
   const cycles=packet.candidates?.filter(isCycle).flatMap(seed=>cleanTitles(seed).slice(0,2)
     .map(title=>({title,author:seed.author,popularity:seed.votes})))||[]
   return cycles.length?{...packet,books:[...packet.books,...cycles]}:packet
 })
 if(corrected&&corrected.length<=100&&searchKey(corrected)!==searchKey(cleanSearch(input)))
   return {term:corrected,corrected}
 if(hints.length)return {term:request.text,topicHints:hints}
}
