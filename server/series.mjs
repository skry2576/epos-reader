import {boundedFetch} from './network.mjs'
import {titleKey,seriesForQuery,sameAuthor} from '../web/lib/series.js'
import {wikidataSeries} from './series-wikidata.mjs'

// https://github.com/FantLab/FantLab-API/blob/master/Docs/work.md
// A result can belong to a cycle, a subcycle, an anthology and a universe.
// Keep the innermost named cycle, using the work ID rather than its spelling.
const digits=value=>/^[1-9]\d{0,14}$/.test(String(value))?String(value):''
const clean=value=>typeof value==='string'&&value.isWellFormed()?value.replace(/<[^>]*>/g,'')
  .replace(/[\s\u0000-\u001f]+/g,' ').trim().slice(0,280):''
const distinct=values=>[...new Set(values.filter(Boolean))]
const year=value=>/^[12]\d{3}$/.test(String(value))?Number(value):undefined
const authorList=row=>(row.authors||[]).filter(a=>a?.type!=='art'&&a?.role!=='art').slice(0,8)
  .map(a=>({id:digits(a.id),name:clean(a.name),original:clean(a.name_orig)}))
const groupTypes=new Set(['cycle','epic'])
const byDate=(a,b)=>(a.year||9999)-(b.year||9999)

// A few catalogues group prequels, companions and spin-offs under one heading.
// Use the author's or publisher's reading order where it differs from the tree.
// All other series work without a dictionary of titles or individual book rules.
const editorial={
  // https://ast.ru/cycle/tsikl-vedmak/
  '2959':{title:'Ведьмак',order:[2961,2960,2962,2963,2964,2965,2966,491411,1984281],story:true},
  // https://georgerrmartin.com/all-books/cover-gallery/a-song-of-ice-and-fire/
  '4133':{exclude:[1080415]},
  // https://eksmo.ru/book/komplekt-trilogiya-vospominaniya-o-proshlom-zemli-ITD1459716/
  '602239':{exclude:[1014151],aliases:['Воспоминания о прошлом Земли']},
  // https://rickriordan.com/series/percy-jackson-and-the-olympians/
  '138065':{aliases:['Перси Джексон','Percy Jackson'],append:'2502206'},
  '11140':{title:'Хроники Нарнии',story:true},
  '214574':{story:true},
  '55252':{aliases:['Сталкер','Stalker']}
}
const extraTitles={
  '1741617':['Чаша богов','Перси Джексон и Чаша богов'],
  '1938681':['Гнев тройной богини','Перси Джексон и Гнев тройной богини','Гнев тройственной богини']
}

export function catalogWork(row,id){
 if(!row||digits(row.work_id)!==String(id))throw Error('Неверный идентификатор произведения')
 const parents=[]
 for(const chain of (row.parents?.cycles||[]).slice(0,8)){
   if(!Array.isArray(chain))continue
   const parent=chain.findLast(p=>[4,13].includes(Number(p?.work_type_id))||['цикл','роман-эпопея'].includes(p?.work_type))
   if(parent&&digits(parent.work_id))parents.push(String(parent.work_id))
 }
 const item={
   id:String(id),parents:distinct(parents),type:row.work_type_name,
   authors:authorList(row),title:clean(row.work_name),original:clean(row.work_name_orig),
   aliases:Array.isArray(row.work_name_alts)?row.work_name_alts.slice(0,16).map(clean).filter(Boolean):[],
   children:[],nested:[]
 }
 if(!groupTypes.has(item.type))return item
 // Shared universes publish entire novels under smaller cycles, each with
 // a different writer. Do not treat the umbrella attribution as an author.
 item.shared=item.authors.some(a=>/^межавторский цикл$/iu.test(a.name))
 const parentsByDepth=[]
 for(const child of (row.children||[]).slice(0,1500)){
   const depth=Number(child?.deep)
   if(!Number.isInteger(depth)||depth<1||depth>8)continue
   parentsByDepth.length=depth-1
   if(!child||!digits(child.work_id)||
      Number(child.work_published)===0||Number(child.work_preparing)===1||Number(child.work_notfinished)===1)continue
   const title=clean(child.work_name),original=clean(child.work_name_orig)
   if(!title&&!original)continue
   // Follow subcycles, never chapters inside a novel. The primary series
   // can contain another author's prequels alongside the main sequence.
   const parent=parentsByDepth[depth-2]
   if(groupTypes.has(child.work_type_name)){
     if(item.shared||(depth===1||parent)&&matchWriter(authorList(child),item.authors))
       parentsByDepth[depth-1]=title||original
   }
   if(item.shared){
     if(!['novel','antology','anthology','collection'].includes(child.work_type_name))continue
   }else if(depth>1&&(!parent||child.work_type_name!=='novel'))continue
   const target=!item.shared&&depth>1?item.nested:item.children
   target.push({id:String(child.work_id),type:child.work_type_name,title,original,
     votes:Math.max(0,Number(child.val_voters)||0),
     ...(item.shared?{cycle:parentsByDepth.filter(Boolean).at(-1)}:{}),
     alt:clean(child.work_name_alt),year:year(child.work_year),authors:authorList(child)})
 }
 return item
}

function matchWriter(authors,credits){
 return !authors.length||!credits.length||authors.some(a=>credits.some(b=>
   a.id&&b.id?a.id===b.id:sameAuthor(a.name,b.name)))
}
function mainWorks(group,extra){
 const spec=editorial[group.id]||{}
 const all=[...group.children,...(extra?.children||[])]
 const set=new Set(),rows=[]
 for(const c of all){
   if(set.has(c.id)||!group.shared&&!matchWriter(c.authors,group.authors)||spec.exclude?.includes(Number(c.id)))continue
   rows.push(c)
   set.add(c.id)
 }
 if(group.shared)return rows
 const novels=rows.filter(c=>c.type==='novel')
 if(!spec.order&&novels.length<2&&group.nested?.length){
   const parts=group.nested.filter(c=>{
     if(set.has(c.id)||!matchWriter(c.authors,group.authors))return false
     set.add(c.id)
     return true
   })
   if(parts.length>=2)return [...novels,...parts]
 }
 const collections=rows.filter(c=>c.type==='collection')
 // Some series are principally story collections interleaved with novels.
 // Keep these books together, without numbering their individual stories.
 if(collections.length>=2&&collections.length>=novels.length&&novels.length)
   return rows.filter(c=>c.type==='novel'||c.type==='collection')
 if(spec.order)return rows.filter(c=>spec.order.includes(Number(c.id))||c.type==='novel')
 if(novels.length>=2)return novels
 for(const types of [['novel','story','novella'],['collection'],['piece'],['story','novella','shortstory']]){
   const selected=rows.filter(c=>types.includes(c.type))
   if(selected.length>=2)return selected
 }
 return []
}

export function formatSeries(group,lang='ru',extra){
 const spec=editorial[group.id]||{}
 const en=lang==='en'
 const rows=mainWorks(group,extra)
 if(rows.length<2||rows.length>(group.shared?750:120))return
 const display=/^[А-ЯЁ]{5,}$/u.test(group.title)?group.title[0]+group.title.slice(1).toLowerCase():group.title
 const title=(en&&group.original)||spec.title||display||group.original
 const credits=group.authors.length?group.authors:rows[0].authors
 const author=credits.map(a=>en&&a.original||a.name||a.original).filter(Boolean).join(', ')
 if(!author||!title)return
 const alias=items=>distinct(items).filter(s=>s!==title)
 const series={id:'fl-'+group.id,title,author,
   ...(group.shared?{shared:true}:{}),
   aliases:alias([group.title,group.original,...(group.aliases||[]),...(spec.aliases||[])]),
   authorAliases:distinct(credits.flatMap(c=>[c.name,c.original])).filter(a=>a!==author),
   source:'https://fantlab.ru/work'+group.id}
 const tree=rows.map(c=>{
   const extra=extraTitles[c.id]||[]
   const local=group.shared&&lang==='ru'&&!/[а-яё]/iu.test(c.title)&&/[а-яё]/iu.test(c.alt)&&!c.alt.includes(';')?c.alt:''
   const name=(en&&c.original)||local||c.title||extra[0]||c.original
   const aliases=distinct([c.title,c.original,...(c.alt||'').split(/;\s*/),...extra]).filter(s=>s!==name)
   const writer=c.authors.map(a=>en&&a.original||a.name||a.original).filter(Boolean).join(', ')
   return {id:'fl-'+c.id,title:name,year:c.year,aliases,...(c.votes||group.shared?{votes:c.votes}:{}),...(group.shared?{
     author:writer==='Неизвестный составитель'?'Сборник':writer,cycle:c.cycle
   }:{})}
 })
 const released=[...tree].sort(byDate)
 // Do not generate alternative chronologies if the catalogue has missing years.
 const complete=tree.every(v=>v.year)
 if(spec.order){
   const order=new Map(spec.order.map((id,i)=>['fl-'+id,i]))
   series.volumes=[...tree].sort((a,b)=>(order.get(a.id)??999)-(order.get(b.id)??999))
 }else series.volumes=complete||group.shared?released:tree
 const differs=list=>list.some((v,i)=>v.id!==series.volumes[i].id)
 if(complete&&!group.shared&&differs(tree)){
   series.timeline=tree.map(v=>v.id)
   series.timelineLabel=spec.story?'По сюжету':'По циклу'
 }
 if(complete&&differs(released))series.publication=released.map(v=>v.id)
 return series
}

function shortlist(hints,query){
 const q=titleKey(query).replace(/^(?:серия книг|серия|цикл) /,'')
 const weight={novel:12,epic:12,cycle:10,collection:8,story:7,novella:7,shortstory:1}
 const ranked=[]
 for(const seed of hints||[]){
   if(!digits(seed.id))continue
   const author=titleKey(seed.author)
   const details=editorial[seed.id]
   const titles=[...seed.titles,details?.title,...(details?.aliases||[])].filter(Boolean)
   const value=Math.max(...titles.map(label=>{
     const title=titleKey(label)
     if(q===title||q===author+' '+title||q===title+' '+author)return 100
     if(q.length<4)return 0
     if(title.startsWith(q+' '))return groupTypes.has(seed.kind)?85:75
     if(q.length>=5&&(' '+title+' ').includes(' '+q+' '))return 50
     return 0
   }))
   if(value>0)ranked.push({...seed,score:value+(weight[seed.kind]||0)+Math.log10(1+Math.max(seed.votes||0,0))*8})
 }
 return ranked.sort((a,b)=>b.score-a.score)
}

async function json(url,signal){
 const bytes=await boundedFetch(url,4*1024*1024,{signal,headers:{Accept:'application/json'}})
 return JSON.parse(bytes.toString('utf8'))
}

// No text, cover art or descriptions are retained. Concurrent clients share
// a short bounded metadata request even when one of them cancels its search.
export function createSeries({get=json}={}){
 const works=new Map(),pending=new Map()
 async function work(id){
   if(!digits(id))return
   const old=works.get(id)
   if(old?.expires>Date.now())return old.data
   if(pending.has(id))return pending.get(id)
   const load=(async()=>{
     const row=await get('https://api.fantlab.ru/work/'+id+'/extended',AbortSignal.timeout(4500))
     const data=catalogWork(row,id)
     works.set(id,{data,expires:Date.now()+12*3600000})
     if(works.size>160)works.delete(works.keys().next().value)
     return data
   })().finally(()=>pending.delete(id))
   pending.set(id,load)
   return load
 }

 return async function series(query,lang,signal,lookup){
   const options=shortlist(await lookup('fantlab'),query)
   const visited=new Set()
   let best
   for(const candidate of options.slice(0,3)){
     signal.throwIfAborted()
     try{
       const item=await work(candidate.id)
       signal.throwIfAborted()
       const id=groupTypes.has(item.type)?item.id:item.parents[0]
       if(!id)continue
       const root=id==='2502206'?'138065':id
       if(visited.has(root))continue
       visited.add(root)
       const [group,extra]=await Promise.all([work(root),editorial[root]?.append?
         work(editorial[root].append).catch(()=>null):null])
       const result=formatSeries(group,lang,extra)
       if(!result||(!groupTypes.has(item.type)&&!result.volumes.some(v=>v.id==='fl-'+item.id)))continue
       const found=seriesForQuery(result,query)
       if(!found)continue
       if(!best||found.score>best.score)best=found
       if(found.score>=95||found.score===80&&groupTypes.has(item.type))break
     }catch{signal.throwIfAborted()}
   }
   if(best)return best.series
   signal.throwIfAborted()
   const fallback=await lookup('wikidata')
   return wikidataSeries(query,lang,fallback,get,signal)
 }
}
