import {h, $, icon, button, norm, empty} from '../lib/ui.js'
import {books, state, library, labels,downloads,searchSources,downloadableSources,torrentSources} from '../lib/store.js'
import {rankBooks,languages,canDownload,inSelectedSeries} from '../lib/rank.js'
import {head, row} from './shelf.js'
import {cachedSeries,cachedContext,knownHints,rememberSeries,seriesCard,requestSeries} from './series.js'
import {seriesContext,volumeHint} from '../lib/series-query.js'
import {seriesForQuery,volumeIndex,bookCount} from '../lib/series.js'
import {discover,resultHints} from '../lib/discovery.js'
import {coverage,meaningful,searchKey} from '../lib/search-text.js'

export const searchState={term:'',statuses:new Map(),loading:false,error:'',sort:'match',results:[],groups:[],limit:30,hints:[]}
const S=searchState
let running, delay, seriesRequest
const refreshed=new Set()
const updates=new EventTarget()
let recentTitles=[]
export function downloadOptions(id){
 const original=S.results
 const group=()=>S.groups.find(g=>g.versions.some(v=>v.id===id))
 return {
   versions:()=>original===S.results?group()?.versions||[]:[],
   waitForMore(signal,remaining){
     if(!S.loading||original!==S.results||!group())return false
     return new Promise((resolve,reject)=>{
       const cleanup=()=>{
         clearTimeout(timer)
         signal.removeEventListener('abort',stop)
         updates.removeEventListener('update',received)
       }
       const stop=()=>{cleanup();reject(signal.reason)}
       const received=()=>{cleanup();resolve(true)}
       const timer=setTimeout(()=>{cleanup();resolve(false)},remaining)
       signal.addEventListener('abort',stop,{once:true})
       updates.addEventListener('update',received,{once:true})
     })
   }
 }
}
const queryName=str=>str.replace(/\s*\.(book|epub|fb2|mobi|pdf|txt)\s*$/i,'').trim()
export const preferredFormat=()=>S.term.match(/\.(epub|fb2|txt)\s*$/i)?.[1]?.toLowerCase()||'epub'
export const sourceCount=()=>searchSources.size
export function sourcesList(){
 const entries=Array.from(searchSources,id=>[id,labels[id]])
 function section(type,title){
   const files=type!=='info'
   const matches=entries.filter(([id])=>type==='torrent'?torrentSources.has(id):!torrentSources.has(id)&&downloadableSources.has(id)===files)
   if(!matches.length)return ''
   return '<div class="eyebrow">'+title+'</div>'+matches.map(([id,label])=>{
     const s=S.statuses.get(id)
     const rows=s?.books.filter(b=>!files||canDownload(b))||[]
     const releases=type==='torrent'&&new Set(rows.map(b=>['rutor','booktracker','nnm','ddgroup'].includes(id)?b.readUrl?.split('/')[4]:b.id)).size
     const totals=releases?'Раздач · '+releases+'<br>Книг · '+rows.length:'Найдено '+rows.length
     return `<div class="source-state"><span>${h(label)}</span><small>${s?s.ok?totals:'Недоступен':S.loading?'Поиск…':'Подключён'}</small></div>`
   }).join('')
 }
 const responded=[...torrentSources].filter(id=>S.statuses.get(id)?.ok).length
 const trackers='Торрент-источники · '+(S.term.length>=2?'проверено '+responded+' из ':'')+torrentSources.size
 return section('torrent',trackers)+section('books','Прямое скачивание')+section('info','Названия и оценки')
}
export function searchView(){
 return head('Поиск',button('sources','Источники поиска','more'))+`
 <form id="find" class="find" role="search">
  ${icon('search',21)}<input type="search" id="query" aria-label="Название, автор или ISBN" placeholder="Название, автор или ISBN" autocomplete="off" maxlength="100" enterkeyhint="search" value="${h(S.term)}">
  ${button('clear','Очистить','close')}
 </form><div class="search-prefs">
 <button data-act="language" class="lang">${h(languages[state.settings.language])} ${icon('right',15)}</button>
 <button data-act="order" class="lang">${S.sort==='popular'?'По популярности':'По совпадению'} ${icon('right',15)}</button>
 </div><div id="results"></div>`
}
export const languageChoices=(selected,id='')=>Object.entries(languages).filter(([key])=>!id||key!=='all').map(([key,label])=>`<button class="option" data-act="choose-lang" data-lang="${key}" data-id="${h(id)}">${label} ${selected===key?icon('check',19):''}</button>`).join('')
export function variants(book) {
 const items=S.groups.find(g=>g.b.id===book.id)?.versions.filter(canDownload)||[]
 if(items.length<2)return ''
 return `<details><summary>Другие источники · ${items.length-1}</summary>${items.filter(b=>b.id!==book.id).map(b=>`<button class="option" data-act="info" data-id="${b.id}">${h(labels[b.source])} ${b.year?'· '+h(b.year):''} ${icon('right',15)}</button>`).join('')}</details>`
}
function resultsList(term){
 const keys=meaningful(term)
 const local=library().filter(b=>coverage(keys,searchKey(b.title+' '+b.author).split(' '))||
   S.series?.index===-1&&!S.plan?.focus&&volumeIndex(S.series.series,b)>=0)
 const merged=new Map(S.results.map(b=>[b.id,b]))
 for(const item of local)if(canDownload(item)||!merged.has(item.id))merged.set(item.id,item)
 const groups=rankBooks(merged.values(),term,state.settings.language,S.sort,false,downloads,S.plan)
 if(state.settings.language==='ru'){
   for(const {b,versions} of groups){
     if(!/[а-яё]/i.test(b.author)&&!downloads.has(b.id)){
       const credit=versions.find(v=>/[а-яё]/i.test(v.author)&&v.author!=='Автор не указан')
       if(credit)b.author=credit.author
     }
   }
 }
 return groups
}
function hintButtons(term,ready){
 if(S.literal||term.length<2||!S.typing&&ready.length&&!S.topics?.length)return ''
 const seen=new Set([searchKey(S.term),searchKey(S.series?.series.title)])
 const hints=[]
 const add=hint=>{
   const key=searchKey(hint.title)
   if(!key||seen.has(key)||hints.length===3)return
   seen.add(key)
   hints.push(hint)
 }
 for(const hint of [...(S.topics||[]),...S.hints])add(hint)
 if(hints.length<3&&!ready.length&&!S.series&&S.results.length){
   const catalog=S.results.filter(b=>!canDownload(b))
   for(const hint of resultHints(term,catalog))add(hint)
 }
 if(!hints.length||ready.length&&S.series)return ''
 return `<div class="search-hints" role="group" aria-label="Подсказки поиска">${hints.map(o=>
   `<button type="button" data-act="suggest" data-query="${h(o.query)}">${icon('search',17)}<span>${h(o.title)}</span><small>${h(o.subtitle)}</small></button>`).join('')}</div>`
}
export function showSearch(){
 updates.dispatchEvent(new Event('update'))
 if(!$('#results'))return
 $('[data-act="clear"]').hidden=!S.term
 const term=S.corrected||S.plan?.term||queryName(S.term)
 S.groups=term?resultsList(term):[]
 const sources=Array.from(S.statuses.values()).filter(s=>s.ok).length
 let html=''
 if(term){
   const files=S.groups.filter(g=>canDownload(g.b))
   const narrow=S.plan?.series&&(!S.plan.volume||S.corrected)
   const ready=narrow?files.filter(g=>inSelectedSeries(g,S.plan)):files
   const suggestions=hintButtons(term,ready)
   const byTopic=S.topics?.length&&suggestions&&!S.series
   if(byTopic)html+='<div class="eyebrow">По описанию</div>'
   else if(S.corrected)html+=`<div class="search-scope"><span>Поиск по «${h(S.corrected)}»</span><button class="textlink" data-act="literal">Искать как введено</button></div>`
   if(S.series)html+=seriesCard(S.series)
   html+=suggestions
   if(byTopic)html+='<button class="textlink" data-act="literal">Искать как введено</button>'
   const nearest=S.groups[0]
   const pending=[...searchSources].filter(id=>!S.statuses.has(id))
   const progress=pending.some(id=>torrentSources.has(id))?'Ищу в раздачах…':pending.length===1?'Проверяю '+labels[pending[0]]+'…':'Ищу полный текст…'
   const tally=ready.length?`<span class="sub-count">${S.series?.series.shared?'В поиске':'С файлами'} · ${bookCount(ready.length)}</span>`:''
   if(term.length<2||S.loading||ready.length>12)html+=`<div class="search-status" role="status">${term.length<2?'Ещё один символ':S.loading?[tally,h(progress)].filter(Boolean).join(' · '):tally}</div>`
   if(term.length>=2&&!S.loading&&!ready.length&&!byTopic){
     const interrupted=[...torrentSources].some(id=>!S.statuses.get(id)?.ok)
     const reason=S.error||(!sources?'Источники не ответили. Проверьте интернет.':interrupted?'Часть трекеров не ответила. Повторите поиск чуть позже.':'Полный файл в подключённых источниках не найден.')
     if(S.series?.index===-1){
       const help=S.plan?.focus?'Подходящих файлов нет. Уточните название или выберите книгу в серии.':'Выберите книгу в списке серии, чтобы поискать её отдельно.'
       html+=`<div class="missing"><p>${h(interrupted||S.error||!sources?reason:help)}</p></div>`
     }else if(nearest&&!canDownload(nearest.b)&&nearest.match>=2){
       html+=`<div class="missing"><b>${h(nearest.b.title)}</b><span>${h(nearest.b.author)}</span><p>${h(reason)}</p><button class="textlink" data-act="file">${icon('file',18)} Открыть книгу или .torrent</button></div>`
     }else if(!ready.length){
       html+=empty('Книга не найдена',interrupted||S.error||!sources?reason:'Уточните название или выберите все языки.')
     }
     if(!ready.length&&!html.includes('data-act="file"'))html+='<button class="textlink" data-act="file">'+icon('file',18)+' Открыть книгу или .torrent</button>'
     if(!ready.length&&(S.error||sources<sourceCount()))html+='<button class="textlink" data-act="retry">Повторить поиск</button>'
   }
   html+=ready.slice(0,S.limit).map(g=>{
     const index=S.series&&!S.series.series.shared?g.position??g.versions.map(b=>volumeIndex(S.series.series,b)).find(i=>i>=0):undefined
     return row(g.b,true,index)
   }).join('')
   if(ready.length>S.limit)html+=`<button class="textlink search-more" data-act="search-more">Показать ещё · ${Math.min(ready.length-S.limit,30)}</button>`
   if(!S.corrected&&!S.literal&&files.length>ready.length)html+='<button class="textlink" data-act="literal">Показать совпадения вне серии</button>'
 }
 $('#results').innerHTML=html
 if($('#source-stats'))$('#source-stats').innerHTML=sourcesList()
 if($('.series-view')||$('.series-slot'))document.dispatchEvent(new Event('epos-catalogue'))
}
async function lookupSeries(q,ctl){
 seriesRequest?.abort()
 if(S.literal||S.plan?.series?.shared)return
 const key=state.settings.language+'|'+norm(q)
 if(S.series&&refreshed.has(key))return
 const current=seriesRequest=new AbortController()
 const signal=AbortSignal.any([current.signal,ctl.signal,AbortSignal.timeout(11500)])
 try{
   const series=await requestSeries(q,state.settings.language,signal)
   if(signal.aborted||running!==ctl||!series)return
   const detail=seriesContext(q,series)
   const hit=detail?{series,index:detail.volume?series.volumes.indexOf(detail.volume):-1}:seriesForQuery(series,q)
   if(!hit)return
   if(detail){
     S.plan={...S.plan,...detail}
     if(detail.corrected)S.corrected=detail.corrected
     const suggestions=detail.hints||(!detail.volume?series.volumes.slice(0,3).map(v=>volumeHint(series,v)):[])
     S.hints=[...suggestions,...S.hints]
   }
   rememberSeries(series)
   refreshed.add(key)
   if(refreshed.size>100)refreshed.delete(refreshed.values().next().value)
   S.series=hit
   showSearch()
 }catch{/* Series metadata is optional. Keep the existing results and offline cache. */}
}
export function setQuery(value,instant=false,literal=false){
 clearTimeout(delay)
 const previous=running
 running=undefined
 // Coalesce quick successive submits. Detach stale results immediately, then
 // let Android WebView finish starting the old response before cancelling it.
 if(previous){
   if(globalThis.EposAndroid)setTimeout(()=>previous.abort(),350)
   else previous.abort()
 }
 S.term=value
 S.typing=!instant
 S.literal=literal
 S.limit=30
 if(S.results.length)recentTitles=S.results.slice(0,500).map(({title,author,language,popularity})=>({title,author,language,popularity}))
 S.results=[]
 S.statuses.clear()
 S.error=''
 S.topics=[]
 const q=queryName(value)
 const base=literal?{term:q,hints:[]}:discover(q,state.settings.language)
 const known=!literal&&!base.series&&q.length>=3?cachedContext(q,state.settings.language):undefined
 const plan=S.plan=known?{...base,...known}:base
 S.corrected=plan.corrected||''
 S.hints=!literal&&q.length>=2?[...resultHints(q,library(),2),...knownHints(q,state.settings.language),...plan.hints]:[]
 if(S.hints.length<3&&!literal&&q.length>=2){
   const recent=recentTitles.filter(b=>state.settings.language==='all'||b.language===state.settings.language)
   S.hints.push(...resultHints(q,recent))
 }
 S.series=q.length>=2&&!literal?cachedSeries(plan.term):undefined
 if(plan.series)S.series={series:plan.series,index:plan.volume?plan.series.volumes.indexOf(plan.volume):-1}
 if(books.size>400){
   const keep=new Set(state.library.map(b=>b.id))
   for(const id of books.keys())if(!keep.has(id))books.delete(id)
 }
 S.loading=q.length>=2
 showSearch()
 if(S.loading) delay=setTimeout(()=>run(q),instant?(globalThis.EposAndroid?180:0):630)
}
async function run(q){
 const ctl=running=new AbortController()
 void lookupSeries(S.plan?.series?q:S.plan?.term||q,ctl)
 try {
   const res=await fetch('/api/search?'+new URLSearchParams({q,lang:state.settings.language,stream:'1',...(S.literal?{literal:'1'}:{})}),{signal:ctl.signal})
   if(!res.ok)throw Error((await res.json()).error)
   let text=''
   const stream=res.body.pipeThrough(new TextDecoderStream()).getReader()
   while(true){
     const {done,value}=await stream.read()
     if(done||ctl.signal.aborted||running!==ctl)break
     text+=value
     const lines=text.split('\n')
     text=lines.pop()
     if(!lines.length)continue
     for(const line of lines){
       const packet=JSON.parse(line)
       if(packet.hints?.length)S.topics=packet.hints
       if(packet.context){
         const {term,seriesId,focus}=packet.context
         S.plan={...S.plan,term,focus,seriesId}
       }
       if(packet.corrected&&packet.corrected!==S.corrected){
         S.corrected=packet.corrected
         if(!S.plan?.seriesId){
           S.series=cachedSeries(S.corrected)
           void lookupSeries(S.corrected,ctl)
         }
       }
       S.statuses.set(packet.id,packet)
       for(const b of packet.books){
         if(!books.has(b.id)||!state.library.some(item=>item.id===b.id)||canDownload(b)&&!canDownload(books.get(b.id)))books.set(b.id,b)
         S.results.push(b)
       }
     }
     showSearch()
   }
 }catch(err){
   if(running===ctl&&!ctl.signal.aborted)S.error=err instanceof TypeError?'Сервер поиска недоступен. Попробуйте ещё раз.':err.message
 }finally{if(running===ctl&&!ctl.signal.aborted){S.loading=false;showSearch()}}
}
