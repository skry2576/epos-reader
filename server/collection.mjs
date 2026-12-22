import {bookName} from '../web/lib/formats.js'
import {writerAliases} from '../web/data/subjects.js'
import {searchKey,meaningful,coverage} from '../web/lib/search-text.js'
import {sameAuthor} from '../web/lib/series.js'

const indexes=new WeakMap()
const sequence=/^\s*(?:\d{1,3}(?:[.)]\s*|\s+[-–—]\s*|\s+)|\[\d{1,3}\]\s*)/
const trim=value=>value.replace(sequence,'').replace(/\s+/g,' ').trim()
const separator=/\s+[-–—]\s*|[-–—]\s+|(?<=[а-яё!?.»])[-–—](?=[А-ЯЁ][а-яё]+\s+[А-ЯЁ])/
const person=value=>/^[А-ЯЁ][а-яё-]+(?:\s+(?:[А-ЯЁ][а-яё-]*\.?)){1,2}(?:, .+)?$/u.test(value)
const surnames=author=>[author,...(writerAliases[author]||[])].flatMap(name=>
 (name||'').split(', ').map(a=>searchKey(a).split(' ').at(-1))).filter(w=>w.length>=3)

function indexFor(series){
 if(!indexes.has(series)){
   const index=new Map()
   for(const v of series.volumes){
     const labels=[v.title,...(v.aliases||[])]
     if(v.cycle)labels.push(...labels.map(label=>v.cycle+' '+label))
     for(const key of new Set(labels.map(searchKey))){
       if(!key)continue
       if(!index.has(key))index.set(key,[])
       index.get(key).push(v)
     }
   }
   indexes.set(series,index)
 }
 return indexes.get(series)
}
export function belongsTo(row,series){
 if(!series)return false
 const name=' '+searchKey(row.author)+' '+searchKey(row.title)+' '
 return [series.title,...(series.aliases||[])].some(label=>label.length>=3&&name.includes(' '+searchKey(label)+' '))
}
export const byWriter=(row,series)=>!!series&&!series.shared&&
 [series.author,...(series.authorAliases||[])].some(author=>sameAuthor(row.author,author))

// Match only within the named collection. A same-named file carrying a
// different author's credit must never inherit a volume's identity.
function matchVolume(series,parts,folder){
 const byTitle=indexFor(series)
 for(const [title,credit] of parts){
   const candidates=byTitle.get(searchKey(title))
   if(!candidates?.length)continue
   const context=searchKey(credit||folder).split(' ')
   const exact=candidates.filter(v=>surnames(v.author||series.author).some(name=>context.includes(name)))
   if(exact.length===1)return exact[0]
   if(!credit&&!folder&&candidates.length===1)return candidates[0]
 }
}
const badCredit=/^(?:авторские серии|разные авторы|разные|серия(?: книг)?|книжная серия|издательская серия|сборник|коллектив авторов|автор не указан)$/iu
const editionSuffix=/\s+(?:\[\s*=\s*[^\]\r\n]{1,140}\]|\((?:пер\.|перевод[а-я]* |люб\.\s*пер|нов(?:ая|ый) ред\.)[^)]{0,80}\)|[–—-]\s*(?:19|20)\d{2})$/iu

function editionCandidates(candidates,series){
 const headings=[series.title,...(series.aliases||[])].map(searchKey).filter(t=>t.length>=3)
 const variants=[]
 for(const [title,author] of candidates){
   const clean=title.replace(editionSuffix,'').replace(editionSuffix,'').trim()
   if(clean!==title)variants.push([clean,author])
   // Short credits are common in filenames: "Surname. Series 2. Title".
   const dotted=clean.match(/^([А-ЯЁ][а-яё-]{2,})\.\s+(.+)$/u)
   if(dotted&&!author)variants.push([dotted[2],dotted[1]])
   const rest=searchKey(dotted&&!author?dotted[2]:clean)
   for(const heading of headings){
     if(!rest.startsWith(heading+' '))continue
     const part=rest.slice(heading.length+1).replace(/^(?:(?:книга|том|часть) )?\d{1,3} /u,'')
     variants.push([part,author||dotted?.[1]||''])
   }
 }
 return variants
}

export function fileInfo(file,row,series){
 const parts=file.name.split('/')
 const parent=trim(parts.at(-2)||'')
 const text=trim(bookName(file.name).replace(/\.\d{5,}$/,''))
 const year=text.match(/\(((?:19|20)\d\d)\)$/)?.[1]
 const name=text.replace(/\s*\((?:19|20)\d\d\)$/,'').trim().replace(/\(«([^()]+)»$/u,'(«$1»)')
 const pieces=parent.split(/\s+-\s+/)
 const folder=pieces.length>1?pieces.at(-1):''
 const cycle=pieces.length>1?pieces.slice(0,-1).join(' - '):parent
 const both=name.split(separator)
 const first=both[0],rest=trim(both.slice(1).join(' - '))
 const last=both.at(-1)
 const given=name.match(/^([А-ЯЁ][а-яё-]+(?: и [А-ЯЁ][а-яё-]+)?\s+[А-ЯЁ][а-яё-]+(?:, [А-ЯЁ][а-яё-]+\s+[А-ЯЁ][а-яё-]+)*)\s*\.\s*(.+)/u)
 const credit=badCredit.test(row.author)?'':row.author
 const candidates=[[name,'']]
 if(rest)candidates.push([rest,first],[first,rest])
 if(given)candidates.push([given[2],given[1]])
 if(series){
   if(rest&&[series.title,...(series.aliases||[])].some(t=>searchKey(t)===searchKey(first).replace(/ \d{1,3}$/,'')))
     candidates.push([rest,''])
   if(both.length>2)candidates.push([trim(last),first])
   candidates.push(...editionCandidates(candidates,series))
   const volume=matchVolume(series,candidates,folder||credit)
   if(volume)return {title:volume.title,author:volume.author||series.author,year:volume.year||year,
     workId:volume.id,popularity:volume.votes,cycle:volume.cycle||(series.shared?cycle:undefined)}
 }
 let author=folder||credit||'Автор не указан',title=name
 if(given&&series&&(!cycle||searchKey(given[1])!==searchKey(cycle))&&(!rest||!person(last))&&(!folder||sameAuthor(given[1],folder))){
   author=given[1];title=given[2]
 }else if(rest&&!folder&&series&&person(last)&&sequence.test(bookName(file.name))){
   author=last;title=both.slice(0,-1).join(' - ')
 }else if(rest&&!folder){
   const reversed=person(rest)&&(!person(first)||!!series&&sequence.test(bookName(file.name)))
   author=reversed?rest:first
   title=reversed?first:rest
 }
 if(series?.shared&&cycle&&title.toLowerCase().startsWith(cycle.toLowerCase()+'.')){
   title=trim(title.slice(cycle.length+1))||title
 }
 return {title,author,year,...(series&&cycle&&searchKey(cycle)!==searchKey(series.title)?{cycle:cycle.slice(0,110)}:{})}
}

export function fitsScope(info,scope,filename){
 if(scope.volume){
   if(info.workId)return info.workId===scope.volume.id
   if(![scope.volume.title,...(scope.volume.aliases||[])].map(searchKey).includes(searchKey(info.title)))return false
   const writer=scope.volume.author||scope.series?.author
   return !writer||badCredit.test(info.author)||[writer,...(writerAliases[writer]||[])].some(w=>sameAuthor(w,info.author))
 }
 if(!scope.focus)return true
 const words=searchKey([info.title,info.author,info.cycle,filename,...(writerAliases[info.author]||[])].join(' ')).split(' ')
 return coverage(meaningful(scope.focus),words)>0
}
