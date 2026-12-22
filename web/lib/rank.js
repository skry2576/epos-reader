import {norm} from './ui.js'
import {coverage,meaningful,searchKey} from './search-text.js'
import {writerAliases} from '../data/subjects.js'
import {volumeIndex} from './series.js'
export const languages={ru:'Русский',en:'Английский',uk:'Украинский',de:'Немецкий',fr:'Французский',pl:'Польский',all:'Все языки'}
const normalize=s=>norm(s).replace(/(\p{L})(\d)/gu,'$1 $2').replace(/(\d)(\p{L})/gu,'$1 $2')
const alphabet=Object.fromEntries([...'абвгдежзийклмнопрстуфхцчшщъыьэюя'].map((c,i)=>
 [c,'a b v g d e zh z i i k l m n o p r s t u f kh ts ch sh shch - y - e iu ia'.split(' ')[i]]))
function latin(value){
 return norm(value.replace(/\p{M}/gu,'')).replace(/[а-я]/g,c=>alphabet[c]).normalize('NFKD').replace(/[\p{M}ʹʺ-]/gu,'')
   .replace(/sk(?:y|iy|ij|i)\b/g,'skii').replace(/(?:oy|oj)\b/g,'oi')
}
function identity(book,title,lang){
 const [head,tail]=book.author.split(',')
 const reversed=tail&&!norm(head).includes(' ')
 const parts=latin(reversed?tail:head).split(' ')
 // Library records use both -oev- and -oiev- / -oyev- after a vowel.
 const surname=(reversed?latin(head):parts.pop()).replace(/([aeou])[ijy]ev/g,'$1ev')
 const initial=parts[0]?.[0]||''
 const key=title+'|'+surname+'|'+(book.language||lang)
 return {key,initial}
}
export const isTorrent=b=>b.torrent===true||['iatorrent','booktracker','rutor','academic','nnm','ddgroup'].includes(b.source)
export const hasText=b=>['sample','wiki','file'].includes(b.source)||!!b.readUrl
export const canDownload=b=>hasText(b)&&b.complete!==false&&!/(?:^|[ (])(?:отрывок|фрагмент|excerpt|preview)(?:[ ).,]|$)/i.test(b.title)
export function inSelectedSeries(group,plan){
 const series=plan?.series
 if(!series||series.shared&&!plan.focus&&!plan.volume)return true
 return group.versions.some(b=>{
   if(series.shared&&b.seriesId===series.id&&!plan.volume)return true
   const i=volumeIndex(series,b)
   return i>=0&&(!plan.volume||series.volumes[i].id===plan.volume.id)
 })
}
export function languageMatches(b,lang){
 if(lang==='all')return true
 if(b.language)return b.language===lang
 if(lang==='pl'&&b.source!=='file')return false
 if(b.source==='file')return true
 if(b.source==='sample')return lang==='ru'
 // Some catalogues supply only a translated title. Never mark it as a verified edition.
 if(lang==='ru')return !/[іїєґ]/iu.test(b.title)&&(/[а-яё]/i.test(b.title)||(/^\d+$/.test(b.title)&&/[а-яё]/i.test(b.author)))
 if(lang==='uk')return /[іїєґ]/iu.test(b.title)
 return /[A-Za-z]/.test(b.title)&&!/[а-яё]/i.test(b.title)
}
export function rankBooks(list,term,lang='ru',sort='match',only=false,owned=new Set(),plan={}){
 const query=normalize(term)
 if(!query)return []
 const words=meaningful(query)
 const focus=plan.focus?meaningful(plan.focus):null
 const groups=new Map(),initials=new Map(),items=[],credits=new Map()
 for(const book of list){
   if(!languageMatches(book,lang)||only&&!canDownload(book))continue
   const title=normalize(book.title),name=normalize(book.author)
   // Some trackers publish “Surname Firstname” without a comma. Only join
   // the pair for the same work and language when both names are complete.
   const names=name.split(' ')
   let {key,initial}=identity(book,title,lang)
   if(names.length===2&&names.every(s=>s.length>1)){
     const pair=[title,book.language||lang,...names.sort()].join('|')
     if(credits.has(pair))({key,initial}=credits.get(pair))
     else credits.set(pair,{key,initial})
   }
   if(!initials.has(key))initials.set(key,new Set())
   if(initial)initials.get(key).add(initial)
   items.push({book,title,name,key,initial})
 }
 for(const {book,title,name,key:base,initial} of items){
   // A surname alone is sufficient only when the other catalogues agree on the initial.
   const key=initials.get(base).size>1?base+'|'+initial:base
   const exact=title===query || (lang==='ru'&&latin(title)===latin(query))
   const scoped=!!(plan.series&&book.seriesId===plan.series.id)
   const context=searchKey([title,name,book.cycle,book.seriesTitle,...(writerAliases[book.author]||[])].join(' ')).split(' ')
   const similarity=coverage(focus||words,context)
   if(focus&&!scoped&&!similarity)continue
   const seriesHit=scoped||(book.seriesTitle&&searchKey(book.seriesTitle)===searchKey(query))
   const match=exact?5:name===query||title.startsWith(query+' ')?4:
     seriesHit?(book.workId?4:3):title.includes(query)?3:similarity>=8?2:similarity?1:0
   const informal=/\(си\)|фанфик|самиздат/i.test(book.title)
   const available=canDownload(book)?4:0
   const language=lang==='all'?0:book.language===lang?1:0
   const votes=Math.max(0,Number(book.popularity)||0)
   const russianName=lang==='ru'&&/[а-яё]/i.test(book.author)
   const choice=available*100 + Number(owned.has(book.id))*200 + Number(isTorrent(book))*80+ language*5 + Number(!!book.readUrl)*8 + Number(book.complete===true)*3 + Number(book.source==='openlibrary')*18 + Number(russianName)*5 + Math.min(4,Math.log10(1+votes)) - Number(book.source==='archiveopen'||book.source==='iatorrent'&&book.format==='txt')*15 + Number(['epub','fb2'].includes(book.format))*20
   const group=groups.get(key) || {match,informal,votes:0,available,language,versions:[],choice:-Infinity}
   group.votes=Math.max(group.votes,votes)
   group.match=Math.max(group.match,match)
   group.score=Math.max(group.score||0,similarity)
   group.relevant=group.relevant||!!seriesHit
   group.confirmed=!!(group.confirmed||scoped&&book.workId)
   if(!group.versions.some(b=>b.id===book.id))group.versions.push(book)
   if(choice>group.choice)Object.assign(group,{choice,b:book,available,language,local:owned.has(book.id),torrent:isTorrent(book)})
   groups.set(key,group)
 }
 const broad=plan.series&&!plan.volume&&!focus
 const ordered=broad&&!plan.series.shared
 const ranked=[...groups.values()]
 if(ordered){
   for(const group of ranked){
     group.position=group.versions.map(b=>volumeIndex(plan.series,b)).find(i=>i>=0)
     if(group.position!==undefined)group.votes=Math.max(group.votes,Number(plan.series.volumes[group.position].votes)||0)
   }
 }
 return ranked.sort((a,b)=>{
   const exact=Number(b.match===5)-Number(a.match===5)
   const popularity=b.votes-a.votes
   if(ordered){
     const member=Number(b.position!==undefined)-Number(a.position!==undefined)
     if(member)return member
     if(a.position!==undefined){
       const diff=(sort==='popular'?popularity:0)||a.position-b.position
       if(diff)return diff
     }
   }
   const series=plan.series&&!plan.volume?Number(b.relevant)-Number(a.relevant):0
   const known=broad?Number(b.confirmed)-Number(a.confirmed):0
   return series || known || (broad?popularity:0) || exact || Number(a.informal)-Number(b.informal) || (sort==='popular'?popularity:0) || b.match-a.match || b.score-a.score || b.available-a.available ||
     Number(b.local)-Number(a.local) || Number(b.torrent)-Number(a.torrent) ||
     popularity || b.language-a.language || b.versions.length-a.versions.length || a.b.title.length-b.b.title.length || a.b.title.localeCompare(b.b.title,'ru')
 })
}
