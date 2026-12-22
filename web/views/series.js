import {h,icon} from '../lib/ui.js'
import {bookCount,seriesForQuery,volumeIndex} from '../lib/series.js'
import {library,downloads,state} from '../lib/store.js'
import {canDownload} from '../lib/rank.js'
import {offlineSeries} from '../data/series.js'
import {coverage,meaningful,searchKey} from '../lib/search-text.js'
import {writerAliases,writerLabel} from '../data/subjects.js'
import {seriesQuestion,inSeries,matchingHints} from '../lib/series-query.js'

const storage='epos.series.v1'
const known=new Map()
const offline=new Map(offlineSeries.map(series=>[series.id,series]))
const recents=()=>[...[...known.values()].reverse(),...offlineSeries.filter(s=>!known.has(s.id))]
const valid=s=>s&&typeof s.title==='string'&&typeof s.author==='string'&&/^(fl-\d+|wd-Q\d+)$/.test(s.id)
 &&Array.isArray(s.volumes)&&s.volumes.length>=2&&s.volumes.length<=(s.shared?750:120)
 &&s.volumes.every(v=>typeof v?.title==='string'&&typeof v.id==='string')
try{
 for(const s of JSON.parse(localStorage.getItem(storage)||'[]').slice(-60))if(valid(s))known.set(s.id,s)
}catch{/* A corrupt cache must not prevent the library from opening. */}

export function rememberSeries(series){
 if(!valid(series))return
 known.delete(series.id)
 known.set(series.id,series)
 if(known.size>60)known.delete(known.keys().next().value)
 try{localStorage.setItem(storage,JSON.stringify([...known.values()]))}catch{}
}
export const getSeries=id=>known.get(id)||offline.get(id)
export async function requestSeries(title,lang,signal,author=''){
 const params=new URLSearchParams({q:title,lang})
 if(author)params.set('author',author)
 const res=await fetch('/api/series?'+params,{signal})
 if(!res.ok)return
 const {series}=await res.json()
 if(!signal.aborted&&valid(series))return series
}
export function cachedSeries(query){
 if(!query)return
 let best
 for(const s of recents()){
   const hit=seriesForQuery(s,query)
   if(hit&&hit.score>=(known.has(s.id)?80:95)&&(!best||hit.score>best.score))best=hit
 }
 return best
}
export function cachedContext(query,language){
 if(!query||!['ru','all'].includes(language))return
 const request=seriesQuestion(query)
 if(!request.terms.length||request.stem.length<2)return
 const key=searchKey(request.text)
 const candidates=[]
 for(const series of known.values()){
   const heading=[series.title,...(series.aliases||[])].some(name=>searchKey(name)===key)
   if(!heading&&!request.part&&request.terms.length<2)continue
   const hit=inSeries(request,series)
   if(hit&&(heading||hit.volume||hit.focus))candidates.push(hit)
 }
 candidates.sort((a,b)=>b.score-a.score)
 if(!candidates[1]||candidates[0].score-candidates[1].score>=3)return candidates[0]
}
export function knownHints(query,language){
 if(!query||query.length<3||!['ru','all'].includes(language))return []
 const hints=[]
 let budget=1400
 for(const series of [...known.values()].reverse()){
   if(offline.has(series.id))continue
   hints.push(...matchingHints(query,series,3-hints.length))
   budget-=series.volumes.length
   if(hints.length>=3||budget<=0)break
 }
 return hints
}
export function seriesForBook(book){
 for(const series of recents()){
   const index=volumeIndex(series,book)
   if(index!==-1)return {series,index}
 }
}
export function seriesCard({series,index},compact=false){
 const n=series.volumes.length
 const position=index<0||series.shared?bookCount(n):'Книга '+(index+1)+' из '+n
 const caption=series.shared?'Книги по годам':'Порядок чтения'
 return `<button class="series-card${compact?' compact':''}" data-act="series" data-id="${h(series.id)}" data-index="${index}"
   aria-label="${h('Серия «'+series.title+'». '+position+'. '+caption)}">
   <span class="series-label">${series.shared?'Каталог серии':'Серия'} · ${position}</span>
   <strong>${h(series.title)}</strong>
   <span class="series-link">${icon('list',16)} ${caption}</span>
   ${icon('right',21)}
 </button>`
}
export function filterSeries(view,query){
 const series=getSeries(view.dataset.id)
 if(!series)return
 const terms=meaningful(query)
 let shown=0
 const list=view.querySelector('.volumes')
 for(const li of list.children){
   const v=series.volumes[Number(li.dataset.volume)]
   if(!v)continue
   const tokens=searchKey([v.title,v.author,v.cycle,v.year,...(v.aliases||[]),...(writerAliases[v.author]||[])].join(' ')).split(' ')
   li.hidden=!!terms.length&&!coverage(terms,tokens)
   if(!li.hidden)shown++
 }
 list.scrollTop=0
 const empty=view.querySelector('.series-empty')
 if(empty)empty.hidden=shown>0
}
function orderList(series,key){
 if(!['timeline','publication'].includes(key)||!Array.isArray(series[key]))return series.volumes
 const byId=new Map(series.volumes.map(v=>[v.id,v]))
 const list=series[key].map(id=>byId.get(id))
 return list.every(Boolean)&&new Set(list).size===byId.size?list:series.volumes
}

export function seriesSheet(series,index,groups,order='main'){
 const n=series.volumes.length
 const current=series.volumes[index]
 const orders=[['main',series.publication?'Порядок чтения':'По выходу']]
 if(series.timeline)orders.push(['timeline',series.timelineLabel||'По циклу'])
 if(series.publication)orders.push(['publication','По выходу'])
 const selectors=orders.length>1?`<div class="series-sort" role="group" aria-label="Порядок книг">${orders.map(([key,label])=>
   `<button class="order-choice" data-act="series-order" data-order="${key}" data-id="${h(series.id)}" data-index="${index}" aria-pressed="${key===order}">${h(label)}</button>`).join('')}</div>`:''
 const shelf=new Map(),found=new Map()
 for(const book of library()){
   const i=volumeIndex(series,book)
   if(i>=0&&(!shelf.has(i)||downloads.has(book.id)))shelf.set(i,book)
 }
 for(const group of groups){
   if(!canDownload(group.b))continue
   const i=group.versions.map(b=>volumeIndex(series,b)).find(v=>v>=0)
   if(i!==undefined&&!found.has(i))found.set(i,group.b)
 }
 const list=orderList(series,order)
 const content=list.map((volume,i)=>{
   const j=series.volumes.indexOf(volume)
   const selected=current===volume
   const local=shelf.get(j),available=found.get(j)
   const position=local&&state.progress[local.id]?.percent
   const owned=local&&(downloads.has(local.id)||local.source==='file')
   const action=owned?'open':'series-find'
   const label=owned?'Читать':'Найти'
   const glyph=owned?'book':'search'
   const target=owned?local.id:series.id
   const status=local?(position>=100?'Прочитано':position>0?'На полке · '+Math.round(position)+'%':'На полке'):''
   const details=[volume.year,writerLabel(volume.author),volume.cycle!==volume.title&&volume.cycle,status,selected?'Вы искали':''].filter(Boolean).join(' · ')
   return `<li data-volume="${j}"${selected?' aria-current="true"':''}>
    <button class="volume" data-act="${action}" data-id="${h(target)}" data-index="${j}" aria-label="${h([i+1,volume.title,details,label].filter(Boolean).join('. '))}">
     <span class="volume-number">${i+1}</span>
     <span class="volume-copy"><b>${h(volume.title)}</b>${details?`<small>${h(details)}</small>`:''}</span>
     ${!owned&&available?'':icon(glyph,18)}
    </button>
    ${!owned&&available?`<button class="ib volume-download" data-act="download" data-id="${h(available.id)}" aria-label="${h('Скачать «'+volume.title+'»')}">${icon('download',19)}</button>`:''}
   </li>`
 }).join('')
 return `<section class="series-view" data-id="${h(series.id)}" data-index="${index}" data-order="${h(order)}">
  <div class="series-byline">${h(series.author)} · ${bookCount(n)}</div>
  ${selectors}
  ${n>20?`<label class="find series-filter">${icon('search',19)}<input type="search" id="series-filter" maxlength="100" aria-label="Поиск внутри серии" placeholder="Название, автор или год" autocomplete="off"></label>
    <p class="series-empty" hidden>В этой серии совпадений нет.</p>`:''}
  <ol class="volumes" aria-label="Порядок чтения">${content}</ol>
 </section>`
}
