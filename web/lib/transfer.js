import {norm} from './ui.js'
import {databaseType,libraryArchive,spreadsheetTable,moonBackup,parseOtherJson,parseOtherText,readDatabase} from './reader-exports.js'
import {archive} from './zip.js'
import {bookName,extension,isBook,MAX_ARCHIVE,MAX_BOOK} from './formats.js'
import {sameAuthor} from './series.js'

const MB=1024*1024, MAX_LIST=16*MB
const clean=(s,n=500)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/gu,' ').trim().slice(0,n).toWellFormed():''
const authorOf=v=>clean(Array.isArray(v)?v.join(', '):v,320)||'Автор не указан'
const unknown=a=>!a||a==='Автор не указан'
const getYear=v=>String(v||'').match(/^\d{4}/)?.[0]
const percentOf=v=>Number.isFinite(v)&&v>=0&&v<=100?v:undefined
const lower=s=>norm(s).replace(/\s+/g,' ').trim()
const tooLarge=()=>{throw Error('Список слишком большой. Разделите его на части до 16 МБ.')}
const unrecognized=()=>{throw Error('Не удалось распознать выгрузку. Для ReadEra выберите копию библиотеки, для CSV нужен столбец «Название».')}
const decoder=bytes=>{
 if(bytes[0]===255&&bytes[1]===254)return new TextDecoder('utf-16le').decode(bytes)
 if(bytes[0]===254&&bytes[1]===255)return new TextDecoder('utf-16be').decode(bytes)
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
 catch{return new TextDecoder('windows-1251').decode(bytes)}
}
export const isList=book=>['readera','goodreads','catalog'].includes(book?.source)
export const displayStatus=p=>p===100?'Прочитано':p==null?'Позже':p>0?'Читаю · '+Math.round(p)+'%':'Читаю'

// Only known fields from the selected export are used. Never follow file paths,
// ISBN links or downloads embedded in someone else's spreadsheet.
function *csvRows(text,sep){
 let row=[],cell='',quoted=false
 for(let i=0;i<text.length;i++){
   const c=text[i]
   if(c==='"'&&(quoted||!cell)){
     if(quoted&&text[i+1]==='"'){i++;cell+='"'}
     else quoted=!quoted
   }else if(!quoted&&(c===sep||c==='\n'||c==='\r')){
     row.push(cell);cell=''
     if(row.length>512)tooLarge()
     if(c!==sep){
       if(c==='\r'&&text[i+1]==='\n')i++
       if(row.some(x=>x.trim()))yield row
       row=[]
     }
   }else cell+=c
   if(cell.length>1000000)tooLarge()
 }
 if(quoted)throw Error('В списке CSV не закрыты кавычки. Проверьте файл.')
 row.push(cell)
 if(row.some(x=>x.trim()))yield row
}
export function parseCatalog(text){
 text=text.replace(/^\uFEFF/,'').trimStart()
 const hint=/^sep=([;,\t])[\r\n]+/i.exec(text)
 if(hint)text=text.slice(hint[0].length)
 const header=text.split(/[\r\n]/,1)[0]
 const sep=hint?.[1]||[',',';','\t'].sort((a,b)=>header.split(b).length-header.split(a).length)[0]
 const rows=csvRows(text,sep)
 const names=rows.next().value?.map(lower)||[]
 const col=(...keys)=>keys.map(k=>names.indexOf(k)).find(i=>i>=0)
 const title=col('title','book title','book name','name','название','название книги','наименование','наименование книги','наименования книги','книга','заголовок')
 const author=col('author','authors','book author','author name','автор','авторы','автор книги','автор ы','author l f')
 const year=col('original publication year','year published','pubdate','year','год','год издания')
 const status=col('exclusive shelf','read status','reading status','status','shelf','статус','статус чтения','полка','прочитано')
 const quote=col('highlight','highlight text','quote','quote text','цитата','текст закладки','текст цитаты','выделение','закладка')
 const memo=col('note','notes','заметка','комментарий','примечание')
 const markProgress=col('highlight percent','bookmark percent','позиция закладки')
 const progress=col('progress','percent','read percentage','прогресс','прочитано в процентах','процент','процент чтения')
 if(title==null)throw Error('Нужен заголовок «Название» или Title в первой строке таблицы.')
 const source=names.includes('exclusive shelf')?'goodreads':'catalog'
 const via=names.includes('ссылка на книгу')&&(status!=null||quote!=null)?'LiveLib':
   names.includes('exclusive shelf')?'Goodreads':names.includes('read status')?'StoryGraph':
  names.includes('book title')&&names.includes('highlight')?'Readwise':names.includes('pubdate')?'Calibre':'CSV'
 const records=[],known=new Map()
 let skipped=0
 for(const row of rows){
   const value=clean(row[title])
   if(!value){skipped++;continue}
   const label=lower(row[status]||'')
   const p=clean(row[progress]).replace(/[%\s]/g,'').replace(',','.')
   let percent=p?percentOf(Number(p)):undefined
   if(/^(?:read|finished|completed|прочитан[аоы]?|проч[её]л|прочитал[аи]?|завершено|да|true|1)$/.test(label))percent=100
   else if(percent==null&&/^(?:currently reading|reading|читаю|сейчас читаю|в процессе)$/.test(label))percent=0
   const person=authorOf(row[author]),key=JSON.stringify([value,person])
   let rec=known.get(key)
   if(!rec){
     rec={title:value,author:person,year:getYear(row[year]),source,via,percent,marks:[]}
     known.set(key,rec)
     records.push(rec)
   }else if(percent!=null)rec.percent=Math.max(rec.percent??0,percent)
   else if(quote==null)skipped++
   const excerpt=clean(row[quote],1000)
   if(excerpt){
     const m=clean(row[markProgress]).replace(/[ %]/g,'').replace(',','.')
     rec.marks.push({quote:[excerpt,clean(row[memo],480)].filter(Boolean).join(' — '),percent:m?percentOf(Number(m)):undefined})
   }
   if(records.length>20000)tooLarge()
 }
 return {records,skipped}
}

function eraPosition(raw,fallback={}){
 let p=raw
 if(typeof p==='string'){try{p=JSON.parse(p)}catch{p=null}}
 const ratio=p?.ratio??fallback.note_index
 const pagePath=typeof p?.xPath==='string'&&p.xPath.match(/^\/page\[(\d+)\]/)
 const page=pagePath?Number(pagePath[1]):p?.page??fallback.note_page
 const count=p?.pagesCount
 const percent=Number.isFinite(ratio)&&ratio>=0&&ratio<=1?Math.round(ratio*10000)/100:
   Number.isSafeInteger(page)&&Number.isSafeInteger(count)&&count>0?percentOf(100*page/count):undefined
 return {percent,page:Number.isSafeInteger(page)&&page>=0&&page<1000000?page:undefined}
}
export function parseReadEra(json){
 const docs=Array.isArray(json)?json:json?.docs
 if(!Array.isArray(docs)||!docs.some(d=>d?.data&&Object.keys(d.data).some(k=>k.startsWith('doc_'))))unrecognized()
 if(docs.length>20000)tooLarge()
 const records=[]
 let skipped=0,ignoredMarks=0
 for(const doc of docs){
   const d=doc?.data
   if(!d||Number(d.doc_delete_time)>0){skipped++;continue}
   const alias=clean(d.doc_file_name_title).split(/[\\/]/).at(-1)
   const title=clean(d.user_title)||clean(d.doc_title)||alias
   if(!title){skipped++;continue}
   const format=clean(d.doc_format,16).toLowerCase()
   const position=eraPosition(d.doc_position)
   if(d.doc_have_read_time>0)position.percent=100
   const marks=[]
   for(const field of ['bookmarks','citations']){
     if(!Array.isArray(doc[field]))continue
     for(const m of doc[field]){
       if(!m||m.note_delete_time>0)continue
       const point=eraPosition(m.note_data,m)
       const quote=clean(m.note_body,1000),memo=clean(m.note_extra,480)
       if(point.percent==null&&point.page==null&&!quote){ignoredMarks++;continue}
       marks.push({...point,quote:[quote,memo].filter(Boolean).join(' — ')||'Закладка'})
     }
   }
   records.push({source:'readera',via:'ReadEra',title,author:authorOf(d.user_authors||d.doc_authors),
      alias,format:format||undefined,...position,marks})
 }
 return {records,skipped,ignoredMarks}
}

export async function readList(file,signal){
 if(!file?.size)throw Error('Файл списка пуст.')
 if(file.size>MAX_ARCHIVE)tooLarge()
 const type=extension(file.name)
 if(type==='xlsx'){
   const batch=parseCatalog(await spreadsheetTable(file))
   for(const record of batch.records)if(record.via==='CSV')record.via='XLSX'
   return batch
 }
 if(databaseType.test(file.name))return readDatabase(file,signal)
 if(libraryArchive.test(file.name)){
   const get=archive(new Uint8Array(await file.arrayBuffer()),80*MB)
   const moon=await moonBackup(get,signal)
   if(moon)return moon
   const legacy=get.files.find(f=>/(^|\/)library\.json$/i.test(f.name))
   const parts=get.files.filter(f=>/(^|\/)docs_\d+\.json$/i.test(f.name))
     .sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))
   const extras=get.files.filter(f=>/(?:^|\/)(?:app-(?:Progress|Recent|Bookmarks)\.json|metadata\.\w+\.lua|[^/]+\.(?:csv|tsv|mrexpt|po|bmk\.txt))$/i.test(f.name))
   const selected=parts.length?parts:legacy?[legacy]:extras
   if(!selected.length)unrecognized()
   if(selected.reduce((sum,f)=>sum+f.size,0)>MAX_LIST)tooLarge()
   const result={records:[],skipped:0,ignoredMarks:0}
   for(const f of selected){
     signal?.throwIfAborted()
     const bytes=await get(f.name,MAX_LIST)
     if(!bytes.length)continue
     let parsed
     if(!parts.length&&!legacy)parsed=await readList(new File([bytes],f.name.split('/').at(-1)),signal)
     else {
       const json=JSON.parse(decoder(bytes))
       if(Array.isArray(json)&&json.length===0)continue
       parsed=parseOtherJson(json,f.name)||parseReadEra(json)
     }
     for(const row of parsed.records)result.records.push(row)
     result.skipped+=parsed.skipped;result.ignoredMarks+=parsed.ignoredMarks||0
     if(result.records.length>20000)tooLarge()
   }
   return result
 }
 if(file.size>MAX_LIST)tooLarge()
 const text=decoder(new Uint8Array(await file.arrayBuffer()))
 if(['csv','tsv'].includes(type))return parseCatalog(text)
 const other=parseOtherText(text,file.name)
 if(other)return other
 if(type==='json'||/^\s*[\[{]/.test(text)){
   const json=JSON.parse(text)
   return parseOtherJson(json,file.name)||parseReadEra(json)
 }
 if(['txt','text'].includes(type)&&/^(?:title|название|автор|author)[;,	]/i.test(text))return parseCatalog(text)
 unrecognized()
}

// Open a collection ZIP once at a time, never extracting paths to the device.
// Individual FB2.ZIP, EPUB and comic archives keep the normal reader path.
export async function bookFiles(files,signal){
 const items=[],issues=[]
 // Retain the compressed bytes of at most one archive while reading a batch.
 // The preview keeps the file handles and entry names, never a ZIP per row.
 let activeFile,activeZip
 async function open(file){
   if(file!==activeFile){
     activeFile=activeZip=null
     const bytes=new Uint8Array(await file.arrayBuffer())
     signal?.throwIfAborted()
     activeZip=archive(bytes,512*MB)
     activeFile=file
   }
   return activeZip
 }
 const entry=(file,path,name,size)=>({name,size,load:async()=>new File([await (await open(file))(path,MAX_BOOK)],name)})
 let skipped=0
 for(const file of files){
   signal?.throwIfAborted()
   const name=file.name
   if(!isBook(file.webkitRelativePath||name)){skipped++;continue}
   try{
     if(!file.size)throw Error('Файл пуст')
     if(file.size>MAX_ARCHIVE)throw Error('Больше 256 МБ')
     if(extension(name)==='zip'&&!/\.fb2\.zip$/i.test(name)){
       const get=await open(file)
       if(get.files.some(f=>/(^|\/)(library|docs_\d+)\.json$/i.test(f.name)))throw Error('Выберите этот архив через «Список из приложения»')
       const entries=get.files.filter(f=>isBook(f.name))
       if(entries.length&&!get.has('META-INF/container.xml')&&!get.has('word/document.xml')&&!get.has('META-INF/manifest.xml')){
         for(const f of entries){
           const base=f.name.split('/').at(-1)
           if(f.size>MAX_BOOK||f.locked||!f.size){issues.push({name:base,message:f.locked?'Файл защищён':!f.size?'Файл пуст':'Больше 64 МБ'});continue}
           items.push(entry(file,f.name,base,f.size))
         }
         continue
       }
     }
     if(file.size>MAX_BOOK&&extension(name)!=='zip')throw Error('Больше 64 МБ')
     items.push({name,size:file.size,load:async()=>file})
   }catch(e){issues.push({name,message:e.message})}
 }
 activeFile=activeZip=null
 return {items,issues,skipped}
}

const titleKey=b=>lower(b.title)
const baseKey=s=>lower(bookName(s))
const withoutSeries=v=>lower(v.title.replace(/\s*\([^()]*#\s*\d+(?:\.\d+)?\)\s*$/,''))
export function sameWork(a,b){
 if(!a||!b)return false
 if(a.fileHash&&b.fileHash&&a.fileHash===b.fileHash)return true
 if(!unknown(a.author)&&!unknown(b.author)&&!sameAuthor(a.author,b.author))return false
 if(a.language&&b.language&&a.language!==b.language)return false
 const aKey=titleKey(a),bKey=titleKey(b)
 if(!aKey||!bKey)return false
 if(aKey===bKey)return true
 if(a.fileTag&&a.fileTag===b.fileTag)return true
 if(a.alias&&lower(a.alias)===bKey||b.alias&&lower(b.alias)===aKey)return true
 // Goodreads often appends the name and number of the cycle to the title.
 return a.source==='goodreads'&&withoutSeries(a)===bKey||b.source==='goodreads'&&withoutSeries(b)===aKey
}
export function findWork(book,books){
 const direct=book.fileHash&&books.find(b=>b.fileHash===book.fileHash)
 if(direct)return direct
 const hits=books.filter(b=>sameWork(book,b))
 if(hits.length===1)return hits[0]
 if(hits.length>1&&!unknown(book.author)){
   const credited=hits.filter(b=>!unknown(b.author)&&sameAuthor(b.author,book.author))
   if(credited.length===1)return credited[0]
 }
}
// Narrow candidates before comparing authors. The same ambiguity checks apply
// when looking up one book or a large spreadsheet against a full shelf.
export function workIndex(books){
 const byKey=new Map()
 const keys=b=>new Set([titleKey(b),b.alias&&lower(b.alias),
   b.source==='goodreads'&&withoutSeries(b),b.fileTag&&'tag:'+b.fileTag,b.fileHash&&'hash:'+b.fileHash].filter(Boolean))
 function add(book){
   for(const k of keys(book)){
     if(!byKey.has(k))byKey.set(k,[])
     byKey.get(k).push(book)
   }
 }
 for(const book of books)add(book)
 return {add,find(book){
   const candidates=new Set()
   for(const k of keys(book))for(const b of byKey.get(k)||[])candidates.add(b)
   return findWork(book,[...candidates])
 }}
}
export async function fingerprint(input){
 if(!crypto.subtle)return undefined
 const data=typeof input==='string'?new TextEncoder().encode(input):await input.arrayBuffer()
 const result=new Uint8Array(await crypto.subtle.digest('SHA-256',data))
 return [...result].map(b=>b.toString(16).padStart(2,'0')).join('')
}
export function fileTag(name,stem=false){
 const text=stem?lower(name):baseKey(name)
 return text?fingerprint(text):undefined
}

// Coordinates in the reader are chapter-local UTF-16 offsets, or zero-based
// pages for scans. A list entry stores the ratio and optionally page+1 until
// the file exists. Text matches take precedence over estimated percentages.
export function positionMapper(chapters,format){
 const scan=chapters?.[0]?.kind
 const paged=['pdf','djvu','djv','cbz'].includes(format)
 const starts=[0],texts=[]
 if(chapters&&!scan)for(const c of chapters){
   const text=c.paragraphs.join('\n')
   texts.push(text)
   starts.push(starts.at(-1)+text.length+1)
 }
 const total=starts.at(-1)
 return point=>{
   if(!point)return
   const raw=point.locator?.pending?point.locator:point
   const p=raw.withoutPercent?undefined:percentOf(point.percent)
   const page=paged||scan?raw.page:undefined
   const anchored=page!=null||raw.chapter!=null||raw.paragraph!=null
   const unplaced=()=>point.quote?{chapter:0,offset:0,percent:0,locator:{unplaced:true}}:undefined
   if(!chapters){
     if(p==null&&!anchored&&!point.quote)return
     return {chapter:0,offset:0,percent:p??0,locator:{pending:true,page:raw.page,
       chapter:raw.chapter,paragraph:raw.paragraph,offset:raw.offset,withoutPercent:p==null}}
   }
   if(scan){
     const last=chapters[0].pages-1
     const exact=page!=null&&page<=last
     if(!exact&&p==null)return unplaced()
     const offset=exact?page:Math.round((p||0)*last/100)
     return {chapter:0,offset,percent:exact?(last?Math.round(offset*100/last):100):p||0,
       ...(!exact?{locator:{approx:true}}:{})}
   }
   const quote=point.quote?.split(' — ')[0]?.trim()
   if(quote?.length>=6&&!/^(?:закладка|bookmark)\s*\d*$/i.test(quote)){
     const needle=quote.slice(0,160)
     let nearest,delta=Infinity
     for(let i=0;i<texts.length;i++){
       let at=texts[i].indexOf(needle)
       while(at!==-1){
         const percent=Math.round((starts[i]+at)*10000/total)/100
         const diff=Math.abs(percent-(p||0))
         if(diff<delta){nearest={chapter:i,offset:at,percent};delta=diff}
         at=texts[i].indexOf(needle,at+needle.length)
       }
     }
     if(nearest)return nearest
   }
   if(p==null){
     let chapter=raw.chapter,offset=raw.offset||0
     if(raw.paragraph!=null){
       let remaining=raw.paragraph
       for(let i=0;i<chapters.length;i++){
         if(remaining>=chapters[i].paragraphs.length){remaining-=chapters[i].paragraphs.length;continue}
         chapter=i
         offset=chapters[i].paragraphs.slice(0,remaining).reduce((s,line)=>s+line.length+1,0)
         break
       }
     }
     if(chapter==null||!texts[chapter])return unplaced()
     offset=Math.min(texts[chapter].length-1,offset)
     return {chapter,offset,percent:Math.round((starts[chapter]+offset)*10000/total)/100,locator:{approx:true}}
   }
   const target=Math.min(total-1,Math.floor(p*total/100))
   const chapter=Math.max(0,Math.min(texts.length-1,starts.findLastIndex(x=>x<=target)))
   return {chapter,offset:Math.max(0,Math.min(target-starts[chapter],texts[chapter].length-1)),percent:p,...(p>0&&p<100?{locator:{approx:true}}:{})}
 }
}
export function coordinates(record,chapters){
 const map=positionMapper(chapters,record.format)
 const progress=map(record)
 const marks=[]
 for(const m of record.marks||[]){
   const point=map(m)
   if(point)marks.push({...point,quote:m.quote,...(m.id?{id:m.id}:{})})
 }
 return {progress,marks}
}
