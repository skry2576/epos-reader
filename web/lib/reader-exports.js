import {extension,bookName,bookTypes} from './formats.js'
import {readSidecar} from './reader-lua.js'
import {decoder} from './worker.js'

export const sidecarName=name=>/^(?:metadata\.[a-z0-9]+\.lua|app-(?:progress|bookmarks|recent)\.json|my clippings\.txt|.+\.(?:mrexpt|bmk\.txt|(?:epub|txt|fb2|mobi|pdf|azw3)\.po))$/i.test(name)
export const listName=name=>sidecarName(name)||/\.(?:csv|tsv|xlsx|bak|json|lua|po|mrpro|mrstd|db|sqlite|sqlite3)$/i.test(name)
export const databaseType=/\.(?:db|sqlite|sqlite3)$/i
export const libraryArchive=/\.(?:bak|zip|mrpro|mrstd)$/i
const clean=(v,n=500)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g,' ').trim().slice(0,n).toWellFormed():''
const base=path=>clean(path,4096).split(/[\\/]/).at(-1)
const nameOf=path=>bookTypes.includes(extension(path))?bookName(base(path)):base(path)
const author=v=>clean(Array.isArray(v)?v.join(', '):v,320)||'Автор не указан'
const num=v=>Number.isFinite(v)&&v>=0&&v<=100?v:undefined
const integer=v=>Number.isInteger(v)&&v>=0&&v<1e8?v:undefined
const ratio=v=>num(Math.round(10000*Number(v))/100)
const wrong=()=>{throw Error('Не удалось распознать выгрузку. Проверьте формат или вставьте названия вручную.')}
const values=s=>s&&typeof s==='object'?Object.values(s):[]
const byPage=(page,total)=>num(+page*100/+total)
function cfiPoint(cfi){
 const match=typeof cfi==='string'&&cfi.match(/^(?:epubcfi\()?\/(?:\d+\/)?(\d+)(?:\[[^\]]*\])?!/)
 return match?integer(Math.floor(+match[1]/2)-1):undefined
}
function note(m){
 const n={quote:[clean(m.text,1000),clean(m.memo,480)].filter(Boolean).join(' — '),
   percent:num(m.percent),page:integer(m.page),paragraph:integer(m.paragraph),
   chapter:integer(m.chapter)??cfiPoint(m.cfi),offset:integer(m.offset)}
 if(!n.quote&&[n.percent,n.page,n.chapter,n.paragraph].every(v=>v==null))return
 n.quote||='Закладка'
 return n
}
export function asExport(via,source){
 const records=[]
 let skipped=0,ignoredMarks=0
 for(const row of source){
   const alias=nameOf(row.file)
   const title=clean(row.title)||clean(alias)
   if(!title){skipped++;continue}
   const marks=[]
   for(const m of row.marks||[]){
     const mapped=m&&note(m)
     if(mapped)marks.push(mapped)
     else ignoredMarks++
   }
   const format=clean(row.format,16).toLowerCase()||extension(row.file)
   records.push({source:'catalog',via,title,author:author(row.author),alias:clean(alias),
     format:bookTypes.includes(format)?format:undefined,year:/^\d{4}$/.test(row.year)?row.year:undefined,
     percent:num(row.percent),page:integer(row.page),chapter:integer(row.chapter)??cfiPoint(row.cfi),
     paragraph:integer(row.paragraph),marks})
   if(records.length>20000)throw Error('В списке больше 20 000 книг. Выберите часть библиотеки.')
 }
 if(!records.length)wrong()
 return {records,skipped,ignoredMarks}
}

function librera(json,type){
 const byFile=new Map()
 for(const [id,item] of Object.entries(json||{})){
   if(!item||typeof item!=='object')continue
   const file=base(item.path||item.filePath||item.bookPath||(type==='progress'?id:''))
   if(!file)continue
   if(!byFile.has(file))byFile.set(file,{file,title:item.title,author:item.author,marks:[]})
   const row=byFile.get(file)
   if(type==='progress')row.percent=ratio(item.p)
   if(type==='bookmarks')row.marks.push({text:item.text,memo:item.note,percent:ratio(item.p)})
 }
 return asExport('Librera',byFile.values())
}
function koreader(records){
 return asExport('KOReader',records.map(d=>{
   const props=d.doc_props||d.stats||{}
   const total=d.doc_pages||d.number_of_pages||props.pages
   const percent=d.summary?.status==='complete'?100:ratio(d.percent_finished)??byPage(d.page,total)
   const marks=values(d.entries||d.annotations||d.bookmarks).flat().filter(Boolean).map(m=>{
     const page=Number(m.pageno||m.pageref||m.page||m.pos0?.page)
     return {text:m.text||m.notes,memo:m.note,percent:byPage(page,total),page:page-1}
   })
   return {title:d.title||props.title,author:d.author||props.authors,file:d.file||d.doc_path,
     percent,page:Number(d.page)-1,marks}
 }))
}
function readest(items){
 return asExport('Readest',items.filter(r=>r&&!r.deletedAt).map(b=>{
   const [current,total]=Array.isArray(b.progress)?b.progress:[]
   return {title:b.title,author:b.author||b.authors,file:b.filePath,format:b.format,
     percent:b.readingStatus==='finished'?100:byPage(current,total),
     marks:values(b.booknotes||b.bookNotes).filter(n=>n&&!n.deletedAt).map(n=>({
       text:n.text||n.title,memo:n.note,cfi:n.cfi,percent:ratio(n.progress)
     }))}
 }))
}
export function parseOtherJson(json,name){
 const lib=base(name).match(/^app-(progress|bookmarks|recent)\.json$/i)
 if(lib)return librera(json,lib[1].toLowerCase())
 if(Array.isArray(json?.documents)&&json.documents.some(d=>d&&Array.isArray(d.entries)))return koreader(json.documents)
 if(json?.doc_props||json?.title&&Array.isArray(json?.entries))return koreader([json])
 const books=Array.isArray(json)?json:json?.books
 if(Array.isArray(books)&&books.some(b=>b?.title&&Array.isArray(b.notes)&&b.notes.some(n=>typeof n.content==='string'))){
   // JSON exported from Google Play Books notes. Read only the optional
   // printed page hint in the link, never open it.
   return asExport('Google Play Книги',books.filter(b=>b?.title&&Array.isArray(b.notes)).map(b=>({
     title:b.title,author:b.author,marks:b.notes.filter(Boolean).map(n=>({
       text:n.content,memo:n.note,page:Number(String(n.link||'').match(/[?&]pg=GBS\.PA(\d+)/)?.[1])-1
     }))
   })))
 }
 if(Array.isArray(books)&&books.some(b=>b?.title&&(Array.isArray(b.progress)||b.hash&&b.format)))return readest(books)
}

function kindle(text){
 const result=new Map()
 for(const clip of text.replace(/\r/g,'').split(/^={8,}\s*$/m)){
   const [heading,where,...body]=clip.trim().split('\n')
   if(!heading||!where?.trim().startsWith('-'))continue
   const meta=heading.match(/^(.+?)\s+\(([^()]+)\)$/)
   const title=meta?meta[1]:heading
   let person=meta?.[2]||''
   if(person.includes(', '))person=person.split(', ').reverse().join(' ')
   if(!result.has(heading))result.set(heading,{title,author:person,marks:[]})
   const page=where.match(/(?:page|страниц[а-яё]*|стр\.)\s*[:№]?\s*(\d+)/i)
   const loc=where.match(/(?:location|мест[а-яё]*|позиц[а-яё]*)\s*[:№]?\s*(\d+)/i)
   result.get(heading).marks.push({text:body.join(' ').trim()||(page?'Страница '+page[1]:loc?'Позиция '+loc[1]:'Закладка'),page:page?+page[1]-1:undefined})
 }
 return asExport('Kindle',result.values())
}
function coolReader(text){
 const read=tag=>text.match(new RegExp('^# '+tag+': (.+)$','im'))?.[1]?.trim()
 const marks=[]
 for(const group of text.replace(/\r/g,'').split(/^## (?=\d+(?:[.,]\d+)?%)/m).slice(1)){
   marks.push({percent:parseFloat(group.replace(',','.')),text:group.match(/^<< (.*?)(?=\n>> |$)/ms)?.[1]||group.match(/^## (.+)$/m)?.[1],
     memo:group.match(/^>> ([\s\S]*)/m)?.[1]})
 }
 return asExport('Cool Reader',[{file:read('file name'),title:read('book title'),author:read('author'),marks}])
}
// The printable LiveLib list has one book link per table row. Use the
// visible label only. Both the author's URL and the user's profile stay out.
function liveLib(text){
 const temp=document.createElement('template')
 temp.innerHTML=text
 const root=temp.content
 const title=clean(root.querySelector('h1, title')?.textContent)
 const page=root.querySelector('link[rel=canonical]')?.getAttribute('href')||''
 const read=/\/reader\/[^/]+\/read\/print(?:[/?#]|$)/i.test(page)||/прочитанн|прочитал(?:а)?(?:\s|$)/iu.test(title)
 const reading=/читаю сейчас|сейчас читаю/iu.test(title)
 const result=new Map()
 const anchor=/^(?:(?:https?:)?\/\/(?:www\.)?livelib\.ru)?\/(book|author)\/(\d+)/i
 for(const row of root.querySelectorAll('tr')){
   const links=[...row.querySelectorAll('a[href]')]
   const anchors=key=>links.filter(a=>a.getAttribute('href').match(anchor)?.[1]?.toLowerCase()===key)
   const book=anchors('book').find(a=>clean(a.textContent))
   if(!book)continue
   const id=book.getAttribute('href').match(/\/book\/(\d+)/i)[1]
   const author=anchors('author').map(a=>clean(a.textContent)).filter(Boolean).join(', ')
   const label=clean(row.querySelector('.status, .book-status')?.textContent)
   const percent=label?(/^(?:прочитал[аи]?|прочитано)$/iu.test(label)?100:/^читаю$/iu.test(label)?0:undefined):read?100:reading?0:undefined
   result.set(id,{title:book.textContent,author,percent})
   if(result.size>20000)wrong()
 }
 return asExport('LiveLib',result.values())
}
function pocketbook(text,name){
 // Untrusted HTML only enters an inert template. No links, images or markup
 // are copied into the application, and no remote resources are requested.
 const temp=document.createElement('template')
 temp.innerHTML=text
 const root=temp.content
 const all=[...root.querySelectorAll('div.bookmark')]
 if(!all.length)wrong()
 const title=root.querySelector('.book-title, .bookTitle, h1, title')?.textContent
 const writer=root.querySelector('.book-author, .bookAuthor, .author')?.textContent
 const marks=all.map(el=>({text:el.querySelector('.bm-text')?.textContent,memo:el.querySelector('.bm-note')?.textContent,
    page:parseInt(el.querySelector('.bm-page')?.textContent)-1}))
 return asExport('PocketBook',[{title:title||bookName(name),author:writer,marks}])
}
export function parseOtherText(text,name){
 const file=base(name)
 if(/\.lua$/i.test(file))return koreader([readSidecar(text)])
 if(/\.mrexpt$/i.test(file)){
   const entries=text.replace(/\r/g,'').split(/^#\n/m).map(s=>s.split('\n')).filter(r=>r.length>=13&&/^\d+$/.test(r[4]))
   if(!entries.length)wrong()
   const first=entries[0]
   const marks=entries.map(r=>({chapter:Number(r[4]),offset:Number(r[6]),text:r[12]||r[10],memo:r[11]}))
   return asExport('Moon+ Reader',[{title:first[1],file:first[2]||file.slice(0,-7),marks}])
 }
 if(/\.po$/i.test(file)){
   const m=text.trim().match(/^\d+\*[^@\r\n]*@[^#\r\n]*#[^:\r\n]*:(\d+(?:[.,]\d+)?)%?/)
   const percent=m&&num(Number(m[1].replace(',','.')))
   if(percent==null)wrong()
   return asExport('Moon+ Reader',[{file:file.slice(0,-3),percent}])
 }
 if(/^(?:my clippings|мои вырезки)\.txt$/i.test(file)||/^={8,}\s*$/m.test(text)&&/\n-\s*(Your |Ваша? |Ваше )/i.test(text))return kindle(text)
 if(/# Cool Reader 3 - exported bookmarks|# book title:.*[\s\S]+## \d+[.,]\d+%/i.test(text))return coolReader(text)
 if(/\.html?$/i.test(file)&&/\blivelib\.ru\b/i.test(text)&&/\/book\/\d+/i.test(text))return liveLib(text)
 if(/PocketBook Bookmarks Export|class=["'](?:bookmark |bookmark["'])/i.test(text))return pocketbook(text,name)
 if(/^▪/m.test(text)&&/^─{4,}/m.test(text)){
   const [title,writer]=text.split('\n')[0].split(/\s+-\s+/)
   const marks=[...text.matchAll(/^▪\s*(.+)$/gm)].map(m=>({text:m[1]}))
   return asExport('Moon+ Reader',[{title,author:writer?.replace(/\s*\([^()]*\)\s*$/,''),marks}])
 }
}
export async function readDatabase(file,signal){
 if(file.size>64*1024*1024)throw Error('База больше 64 МБ. Экспортируйте список или заметки отдельно.')
 const worker=decoder()
 try{
   const {via,records}=await worker.run({mode:'library',file},signal)
   return asExport(via,records)
 }finally{worker.close()}
}
export async function moonBackup(zip,signal){
 const list=zip.files.find(f=>/(?:^|\/)_names\.list$/i.test(f.name))
 let database=zip.files.find(f=>/(?:^|\/)mrbooks\.db$/i.test(f.name))
 const maps=[]
 if(list){
   const lines=new TextDecoder().decode(await zip(list.name,1024*1024)).split(/\r?\n/)
   const prefix=list.name.slice(0,-'_names.list'.length)
   const tags=new Map(zip.files.filter(f=>/^(?:.*\/)?\d+\.tag$/i.test(f.name)).map(f=>[base(f.name),f]))
   for(const [i,name] of lines.entries()){
     const item=tags.get((i+1)+'.tag')
     if(item&&prefix&&!item.name.startsWith(prefix))continue
     if(!item)continue
     if(/(?:^|\/)mrbooks\.db$/i.test(name))database=item
     if(/\.po$/i.test(name)&&item.size<4096)maps.push({file:base(name),entry:item.name})
   }
 }
 if(!list&&!database)return
 if(!database)wrong()
 const blob=new Blob([await zip(database.name,64*1024*1024)])
 const result=await readDatabase(blob,signal)
 for(const {file,entry} of maps){
   const txt=new TextDecoder().decode(await zip(entry,4096))
   const rec=parseOtherText(txt,file)?.records?.[0]
   const target=rec&&result.records.find(r=>r.alias===rec.alias)
   if(target)target.percent=rec.percent
 }
 return result
}

// Calibre stores a JSON array inside the EPUB. The spine locator provides
// the chapter, and the highlighted passage can refine the character offset.
export async function epubNotes(get){
 const path='META-INF/calibre_bookmarks.txt'
 if(!get?.has(path))return
 const raw=new TextDecoder().decode(await get(path,4*1024*1024))
 if(!raw.startsWith('encoding=json+base64:'))return
 const bytes=Uint8Array.from(atob(raw.slice(raw.indexOf(':')+1).replace(/\s+/g,'')),c=>c.charCodeAt(0))
 const list=JSON.parse(new TextDecoder().decode(bytes))
 if(!Array.isArray(list))return
 const record={format:'epub',marks:[]}
 for(const item of list){
   if(!item||item.removed)continue
   if(item.type==='last-read'){
     record.chapter=cfiPoint(item.pos)
     record.percent=ratio(item.pos_frac)
   }else if(['bookmark','highlight'].includes(item.type)){
     const m=note({text:item.highlighted_text||item.title,memo:item.notes,cfi:item.start_cfi||item.pos})
     if(m)record.marks.push(m)
   }
 }
 return record
}

// Only cached cell values from the first worksheet are needed. No formulas,
// external relationships, macros or embedded objects are evaluated.
export async function spreadsheetTable(file){
 if(file.size>16*1024*1024)throw Error('Размер таблицы XLSX превышает 16 МБ.')
 const {archive}=await import('./zip.js')
 const zip=archive(new Uint8Array(await file.arrayBuffer()),24*1024*1024)
 const nodes=(parent,name)=>Array.from(parent.getElementsByTagNameNS('*',name))
 const read=async path=>{
   const xml=new TextDecoder().decode(await zip(path,16*1024*1024))
   if(/<!ENTITY|<!DOCTYPE/i.test(xml)||(xml.match(/</g)||[]).length>520000)wrong()
   const doc=new DOMParser().parseFromString(xml,'application/xml')
   if(!doc||nodes(doc,'parsererror').length)wrong()
   return doc
 }
 const sheet=zip.files.filter(f=>/^xl\/worksheets\/sheet\d+\.xml$/i.test(f.name))
   .sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))[0]
 if(!sheet)wrong()
 const strings=zip.has('xl/sharedStrings.xml')?nodes(await read('xl/sharedStrings.xml'),'si').map(n=>n.textContent):[]
 const rows=nodes(await read(sheet.name),'row'),table=[]
 if(rows.length>20001)throw Error('В таблице больше 20 000 строк.')
 let bytes=0
 for(const row of rows){
   const cells=[]
   for(const c of nodes(row,'c')){
     const column=c.getAttribute('r')?.match(/^[A-Z]{1,3}/)?.[0]
     const index=column?[...column].reduce((n,v)=>26*n+v.charCodeAt(0)-64,0)-1:cells.length
     if(index>=512||nodes(c,'f').length)continue
     const v=nodes(c,'v')[0]?.textContent||''
     const type=c.getAttribute('t')
     const value=type==='s'?strings[Number(v)]||'':type==='inlineStr'?nodes(c,'is')[0]?.textContent||'':v
     cells[index]='"'+value.replaceAll('"','""')+'"'
   }
   if(cells.length){
     const line=cells.join(',')
     if((bytes+=line.length)>16*1024*1024)wrong()
     table.push(line)
   }
 }
 return table.join('\n')
}
