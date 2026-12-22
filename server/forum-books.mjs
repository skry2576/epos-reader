import {formatRank,bookName,formatOf,isBook} from '../web/lib/formats.js'
import {searchKey,meaningful,coverage,roman} from '../web/lib/search-text.js'
import {hasBook,plain,unsupported,eligible} from './tracked-books.mjs'
import {writerAliases} from '../web/data/subjects.js'
import {topicURL} from './forum-index.mjs'
import {belongsTo,byWriter,fileInfo,fitsScope} from './collection.mjs'
import {volumeIndex,sameAuthor} from '../web/lib/series.js'

const ext=/\b(?:epub|fb2|azw3|mobi|docx|odt|rtf|txt|pdf|djvu|cbz)\b/gi
const many=/собрани[ея] (?:сочинений|произведений|книг)|(?:^|\s)(?:сборник (?:произведений|книг|романов)|библиотека из|серия книг|книжная серия|цикл(?:\s|:|$)|издательская серия|многоавторск|межавторск)|(?:[2-9]|\d{2,})\s+(?:книг|документ|произведен|роман|том(?:а|ов|ах)?(?:\s|[),\].])|т\.)|том(?:ов|а)\s+\d+\s*[-–]/iu
const placeholder=/^(?:(?:книжная|авторская|издательская) )?сери[яи](?: книг)?$|^(?:разные авторы|автор не указан|коллектив авторов|авторские серии|проект|сборник|цикл)$/iu
const foreign=/\b(?:eng|english|deu|ukr|ger|fra|en|uk|pol|esp|ita|spa|french|german)\b|на (?:английском|украинском|немецком|польском|французском) языке|[іїєґ]/iu
const sequence=/^(?:\d{1,3}[.)]\s*|\[\d{1,3}\]\s*|\d{1,3}\s+(?:[-–—]\s+)?)(?=\D|\d{4})/
const clean=t=>t.replace(sequence,'').trim()
const supportedName=name=>name.length<=235&&/[\p{L}\d]/u.test(name)&&!unsupported.test(name)&&!foreign.test(name)

// The snapshot holds public headings, never an authorization token or a magnet.
// Keep the real title for display, including series numbers and title years.
export function forumRow(source,{topic,label,seeders,section,start=0}){
 if(!label||label.length>500||!Number.isSafeInteger(seeders)||seeders<1||
    !hasBook(label)||foreign.test(label)||!/[а-яё]{2}/iu.test(label))return
 const formats=label.toLowerCase().match(ext)
 if(!formats)return
 const format=formats.sort((a,b)=>formatRank('x.'+a)-formatRank('x.'+b))[0]
 const collection=many.test(label)
 const details=label.search(/\s*\[(?=[^\]]{0,290}\b(?:epub|fb2|azw3|mobi|docx|odt|rtf|txt|pdf|djvu|cbz)\b)|\s+\b(?:epub|fb2|azw3|mobi|docx|odt|rtf|txt|pdf|djvu|cbz)\b/i)
 if(details<=0)return
 const head=label.slice(0,details).trim()
 const year=head.match(/[([]((?:1\d{3}|20\d{2}))(?:\s*[-—–]\s*\d{4})?[\])]/)?.[1]||
    label.slice(details).match(/\b((?:1\d{3}|20\d{2}))\b/)?.[1]
 const description=head.replace(/(?:\s*[(\[]\s*(?:(?:1\d{3}|20\d{2})(?:\s*[-—–]\s*\d{4})?(?: г\.?)?|\d+(?:[-–]\d+)? (?:книг[аи]?|томов|тома|произведений)|обновляемая|сборник)\s*[)\]])+$/iu,'').trim()
 const split=description.match(/^(.{2,146}?)(?:\s+\|\s+|\s+[-–—]\s+|\.\s+(?=(?:собрание|сборник|цикл)\s))(.+)$/iu)
 const author=split?.[1]?.replace(/\s+\/\s+[A-Z].*$/,'').trim()||'Автор не указан'
 const title=(split?.[2]||description).replace(/[. ]+$/,'').trim()
 if(!supportedName(title)||!/[а-яё]{2}/i.test(author+' '+title)||author.length>148)return
 return {topic:String(topic),label,source,seeders,section,start,format,author,title,year,collection,
   language:'ru',url:topicURL(source,topic)}
}

export function matchKey(value){return roman(searchKey(value))}
const termsFor=q=>meaningful(q).map(roman).filter(Boolean)
function score(terms,key){
 if(!terms.length)return 0
 // Do the inexpensive prefix check before allocating words for a heading.
 for(const t of terms){
   if(t.length<=3||/^\d+$/.test(t)){
     if(!(' '+key+' ').includes(' '+t+' '))return 0
   }else{
     // One insertion, deletion or adjacent swap still leaves at least
     // one of these disjoint ends intact, including in a five-letter word.
     const n=Math.min(3,Math.floor((t.length-1)/2))
     if(!key.includes(t.slice(0,n))&&!key.includes(t.slice(-n)))return 0
   }
 }
 return coverage(terms,key.split(' '))
}
export function forumCandidates(index,q,scope={},writer=''){
 const key=matchKey(q),terms=termsFor(q)
 if(!key||!terms.length||terms.length>16)return []
 const series=scope.series
 const titles=new Set(series?(scope.volume?[scope.volume]:series.volumes).flatMap(v=>[v.title,...v.aliases||[]]).map(matchKey):[])
 const authors=[writer,...(!series||series.shared?[]:[series.author,...series.authorAliases||[]])].filter(Boolean).map(termsFor)
 const heads=series?[series.title,...series.aliases||[]].map(matchKey).filter(k=>k.length>=3):[]
 const found=[]
 for(const item of index){
   const {titleKey,authorKey,collection}=item
   const named=heads.some(name=>(' '+titleKey+' ').includes(' '+name+' '))
   const author=(collection||named||titles.has(titleKey))&&authors.some(parts=>parts.length&&parts.every(part=>(' '+authorKey+' ').includes(' '+part+' ')))
   const direct=titleKey===key
   let value=direct?1000:0
   const listed=collection&&!series&&key.length>=3&&item.inside&&(
     item.inside.includes('\n'+key+'\n')||key.length>=8&&terms.length>1&&
       (item.inside.includes(' '+key+'\n')||item.inside.includes('\n'+key+' ')))
   if(series&&!series.shared&&!collection&&!titles.has(titleKey)&&!named&&!direct)continue
   if(series&&!series.shared&&named&&!author&&!direct&&!titles.has(titleKey))continue
   if(series?.shared&&!collection&&!titles.has(titleKey)&&(!named||heads.includes(titleKey)))continue
   if(listed)value+=860
   else if(named)value+=(collection?550:410)+(author?200:0)
   else if(author)value+=collection?310:440
   else if(!direct){
     const matched=score(terms,titleKey+' '+authorKey)
     if(!matched||matched<7&&key.length<6)continue
     value+=matched*15+(titleKey.startsWith(key+' ')?60:titleKey.includes(key)?25:0)
   }
   found.push({item,value:value+Math.min(35,item.seeders)+(collection&&!named?0:11)})
 }
 return found.sort((a,b)=>b.value-a.value).map(e=>e.item)
}

const titleKey=t=>searchKey(t.replace(/\s*(?:\[(?:=|пер\.?)[^\]]*\]|\((?:пер\.|перевод|19\d\d|20\d\d).*?\))$/i,''))
const suffixKey=(name,author)=>{
 let s=clean(bookName(name).replace(/\.\d{5,}$/,''))
 const words=searchKey(author).split(' ')
 const first=s.match(/^([а-яё-]{3,})\.?\s+\d{1,3}[.)]?\s+(.+)$/iu)
 if(first&&words.includes(searchKey(first[1])))s=first[2]
 return s
}
const numbers=/^\s*(?:том|часть|книга|vol\.?)?\s*\d{1,3}\s*$/iu
const separators=/\s+[-–—]\s+/
const personal=/^[А-ЯЁ][а-яё-]+\s+(?:[А-ЯЁ][а-яё-]+|(?:[А-ЯЁ]\.\s*){1,2})(?:\s+[А-ЯЁ][а-яё-]+)?$/u
const people=value=>value.split(/,\s*/).every(v=>personal.test(v))
function entry(raw,row,group='',numbered=false){
 let text=raw.replace(/^(?:[│└├|+\-\s])+/,'').replace(/^[•*]\s*/,'').trim()
 if(!text||text.length>285||/[<>]|https?:|www\.|[@=]|^(?:формат|глава|издательство|качество|сайт|примечани|описание|скриншот|перевод:|ссылка|обновлено|в раздаче)/iu.test(text))return
 const file=isBook(text)&&formatOf(text)!=='zip'
 const listed=sequence.test(text)
 if(!file&&!numbered&&!listed)return
 const filename=file?text:undefined
 text=file?suffixKey(text,row.author):clean(text)
 let author=placeholder.test(row.author)?'':row.author,title=text
 const pair=text.split(separators)
 if(pair.length>1&&(!numbered||file)){
   if(people(pair.at(-1))&&!author){author=pair.pop();title=pair.join(' - ')}
   else if(people(pair[0])&&(!author&&file||searchKey(author)===searchKey(pair[0]))){
     author=pair.shift();title=clean(pair.join(' - '))
   }else if(author&&sequence.test(pair.at(-1)))title=clean(pair.at(-1))
 }
 title=title.replace(/[\s,;]+$/,'').trim()
 if(!supportedName(title)||numbers.test(title)||!/[а-яё]/iu.test(title+author)||/^([а-яё ]+:|романы|повести|рассказы|сборники|фанфики|содержание|оглавление|публицистика|повести и рассказы|вне цикла|сборники рассказов|другое|прочее|разное|циклы?|цикл [«"“].+)$/iu.test(title))return
 return {title,author:author||'Автор не указан',filename,group,format:file?formatOf(filename):row.format}
}

// A book title must be a filename, an explicit table-of-contents line or a
// numbered volume heading. Never convert prose, comments or a mention of
// another work into a book. Do not request hidden or login-only sections.
function publicList(html){
 const posts=html.split(/<div\b[^>]*class="post_body"[^>]*>/i,7)
 const sections=[]
 let uploader
 for(let i=1;i<posts.length;i++){
   // Large lists can span consecutive posts. Compare author markers in
   // memory only, and stop at the first comment or change of uploader.
   const owner=plain(posts[i-1].slice(-1600).match(/<p class="nick">([^<]{1,130})<\/p>/i)?.[1])
   const section=posts[i].split(/<fieldset\b|<div\b[^>]*class="(?:post_footer|signature)"|<!--\s*\/post_body/i,1)[0]
   if(i===1)uploader=owner
   else if(!uploader||owner!==uploader||(section.match(/class="sp-body"[^>]*title="\s*\d{1,3}[.)]/gi)||[]).length<2)break
   sections.push(section)
 }
 return sections.join('\n')
}
export function contents(html,row){
 const post=publicList(html)
 const results=new Map()
 const append=item=>{
   if(!item||results.size>=900)return
   const key=titleKey(item.title)+'|'+searchKey(item.author)
   if(!results.has(key)||item.filename&&!results.get(key).filename)results.set(key,item)
 }
 const heads=[...post.matchAll(/<div\b[^>]*class="sp-body"[^>]*\btitle="([^"]{1,320})"[^>]*>/gi)].slice(0,950)
 let cycle=''
 for(const [i,h] of heads.entries()){
   const label=plain(plain(h[1])).trim()
   if(/^цикл(?:\s|:)/iu.test(label))cycle=label.replace(/^цикл\s*[-:–—]?\s*/iu,'')
   const list=/^(?:список|перечень|состав|содержимое|содержание|оглавление|книги в раздаче|файлы(?:\s|$))/iu.test(label)
   const chunk=post.slice(h.index+h[0].length,heads[i+1]?.index??post.length)
     .split(/<!--\/spoiler-body-->|<\/div>\s*<\/div>\s*(?:$|<div class="(?:sp-wrap|post_))/,1)[0]
   if(sequence.test(label)||/^кн(?:ига|\.)\s+\d+[.)]/iu.test(label)){
     const fields=plain(chunk.slice(0,2400).replace(/<br\s*\/?>|<\/?div\b[^>]*>/gi,' | ')).split(/описание\s*:|аннотация\s*:/i,1)[0]
     const author=fields.match(/(?:^|\|)\s*автор(?:ы)?\s*:\s*([^|:]{3,120})(?=\||$)/iu)?.[1]?.trim()
     const title=fields.match(/(?:^|\|)\s*название\s*:\s*[«"]?([^|:]{2,146}?)[»"]?\s*(?=\||$)/iu)?.[1]
     const cleanLabel=clean(label.replace(/^кн(?:ига|\.)\s+(?=\d+[.)])/iu,'')).replace(/\s*\(\s*\d+\s*(?:-?[яй] )?книг[аи] (?:серии|цикла)\)?\s*$/iu,'')
     let text=title||cleanLabel
     if(author){
       const split=text.match(/^(.+?)\s*[-–—]\s*\.?\s*([^–—-]{3,138})$/u)
       if(split&&(searchKey(split[2])===searchKey(author)||searchKey(split[2].replace(/\s*\([^()]+\)$/,''))===searchKey(author)))text=split[1].trim()
       else if(split&&people(split[2])&&searchKey(split[1]).startsWith(searchKey(split[2])+' '))text=split[1].trim()
     }
     const info=entry(text,author&&supportedName(author)?{...row,author}:row,cycle,true)
     if(info){
       const year=fields.match(/год(?: выпуска| издания)?\s*:+\s*:?\s*((?:19|20)\d\d)/iu)?.[1]
       append({...info,year})
     }
   }
   if(!list&&!/\.(?:fb2|epub|mobi|azw3|txt|docx|pdf|djvu|rtf|odt|cbz)\b/i.test(chunk))continue
   const lines=chunk.replace(/<h3\b[^>]*>[\s\S]*?<\/h3>/gi,'\n')
     .replace(/<span class="post-b">([^<]{1,205})<\/span>|<span style="font-weight:\s*bold;">([^<]{1,205})<\/span>/gi,'\n# $1$2\n')
     .replace(/<br\s*\/?>|<\/?(?:div|li|p)\b[^>]*>/gi,'\n').split('\n')
   let group=''
   for(const line of lines){
     const t=plain(line)
     if(!t||t.length>300)continue
     if(t.startsWith('# ')){
       group=clean(t.slice(2)).split(separators)[0].replace(/^цикл\s+/i,'').replace(/["«»]/gu,'').trim()
       if(!isBook(t))continue
     }
     if(isBook(t)||list&&(sequence.test(t)||row.source==='booktracker'&&t.length<=120&&!/[!?.]{2,}$/.test(t)))
       append(entry(t.replace(/^# /,''),row,group,!sequence.test(t)))
   }
 }
 return [...results.values()]
}

export function editions(row,items,q,scope={}){
 const {series}=scope
 const related=belongsTo(series?.shared?{...row,author:''}:row,series)||byWriter(row,series)
 const authorQuery=!placeholder.test(row.author)&&score(termsFor(q),matchKey(row.author))>=8
 const named=related&&!!series||matchKey(q).length>=4&&score(termsFor(q),matchKey(row.title))>=8&&!/^(?:цикл|сборник|проект|книги|собрание|собрание сочинений)$/i.test(searchKey(q))
 const found=[]
 for(const item of row.collection?items:[{title:row.title,author:row.author,format:row.format}]){
   const book={...item,year:item.year||(!row.collection?row.year:undefined)}
   let volume=-1
   if(series){
     // A parenthesised series label is often appended by one catalogue
     // but absent from the file and from every other catalogue.
     const note=book.title.match(/\s+\(([^()]{3,85})\)$/u)
     if(note&&[series.title,...series.aliases||[]].map(matchKey).some(label=>
       label.length>=3&&(matchKey(note[1])===label||matchKey(note[1]).startsWith(label+' ')))){
       book.title=book.title.slice(0,note.index)
     }
     volume=volumeIndex(series,book)
     if(volume<0&&related){
       const info=fileInfo({name:book.title+'.fb2'},{...row,author:item.author},series)
       if(info.workId)volume=series.volumes.findIndex(v=>v.id===info.workId)
     }
     if(volume>=0){
       const v=series.volumes[volume]
       Object.assign(book,{title:v.title,author:v.author||series.author,year:v.year||book.year,workId:v.id,popularity:v.votes,cycle:v.cycle})
     }
     if(volume<0&&(!series.shared||!related||!row.collection&&matchKey(item.title)===matchKey(series.title)))continue
     if(!fitsScope(book,scope,item.title))continue
     Object.assign(book,{seriesId:series.id,seriesTitle:series.title})
   }else if(row.collection){
     if(!authorQuery&&!named&&score(termsFor(q),matchKey([book.title,book.author,item.group].join(' ')))<7)continue
     if(named)book.seriesTitle=row.title
   }
   // Unnumbered headings, unknown credits and ambiguous multi-author
   // references need a real filename or a confirmed series volume.
   if(row.collection&&!book.workId&&!item.filename&&placeholder.test(item.author))continue
   found.push({...book,original:item.title,credit:item.author})
 }
 return found
}

function fileChoices(torrent){
 // Keep equal filenames in different author folders separate. Choose the
 // preferred format only within one path, e.g. a pair of EPUB and FB2.
 const best=new Map()
 for(const file of eligible(torrent)){
   const path=file.name.split('/').slice(0,-1).join('/')
   const key=path+'/'+titleKey(bookName(file.name))
   if(!best.has(key))best.set(key,file)
 }
 return [...best.values()]
}
export function selectFile(torrent,row,book){
 if(torrent.private)throw Error('Закрытая раздача недоступна.')
 const files=fileChoices(torrent)
 if(!row.collection&&files.length===1)return files[0]
 const authors=[book.author,book.credit,...writerAliases[book.author]||[]].filter(a=>a&&!placeholder.test(a))
 const credits=[...new Set(authors.flatMap(a=>[a,...a.split(/,\s+/)]).map(searchKey))]
 const matchesCredit=s=>{
   if(!s)return false
   return credits.some(c=>c===s||sameAuthor(c,s)||s.length>3&&!s.includes(' ')&&c.split(' ').at(-1)===s)
 }
 const titles=new Set([book.original,book.title].filter(Boolean).map(titleKey).filter(Boolean))
 const labels=[book.cycle,book.group,book.seriesTitle].filter(Boolean).map(searchKey)
 const listed=book.filename&&titleKey(bookName(book.filename))
 const options=[]
 for(const file of files){
   const folder=clean(file.name.split('/').at(-2)||'')
   const parts=folder.split(separators)
   const last=parts.at(-1)
   const authorFolder=matchesCredit(searchKey(last))
   if(credits.length&&parts.length>1&&personal.test(last)&&!authorFolder)continue
   const group=searchKey(parts[0])
   const raw=titleKey(suffixKey(file.name,row.author))
   let value=listed&&titleKey(bookName(file.name))===listed?140:0
   let signed=false
   for(const title of titles){
     if(raw===title){value=Math.max(value,100);continue}
     if(title.length<3||numbers.test(title))continue
     if(raw.endsWith(' '+title)){
       const left=raw.slice(0,-title.length-1).replace(/ \d{1,3}$/,'')
       if(matchesCredit(left)){value=Math.max(value,108);signed=true}
       else if(labels.includes(left)||group&&left===group)value=Math.max(value,95)
     }
     const at=(' '+raw+' ').lastIndexOf(' '+title+' ')
     if(at>=0){
       const left=raw.slice(0,at).trim()
       const right=raw.slice(at+title.length).trim()
       if((!left||labels.includes(left)||left===group)&&matchesCredit(right)){value=Math.max(value,108);signed=true}
     }
     if(title.length>=5&&roman(title)===roman(raw))value=Math.max(value,75)
   }
   if(value)options.push({file,value:value+(authorFolder?8:0)+(labels.includes(group)?3:0),credited:signed||authorFolder})
 }
 options.sort((a,b)=>b.value-a.value||a.file.index-b.file.index)
 const first=options[0],second=options[1]
 const tied=options.filter(o=>o.value===first?.value)
 const copies=tied.every(o=>o.credited&&o.file.size===first.file.size&&formatOf(o.file.name)===formatOf(first.file.name))
 if(!first||first.value===second?.value&&!copies)
   throw Error('В раздаче не удалось однозначно определить книгу.')
 return first.file
}
