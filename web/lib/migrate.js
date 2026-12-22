import {library,downloads,importFile,mergeTransfers,localChapters,localId} from './store.js'
import {readList,bookFiles,sameWork,workIndex,fileTag,coordinates,isList} from './transfer.js'
import {norm} from './ui.js'
import {sidecarName,listName} from './reader-exports.js'

export const newBatch=()=>({items:[],issues:[],skipped:0,ignoredMarks:0})
export function pastedList(text,status){
 const records=[]
 for(const line of text.split(/\r\n?|\n/)){
   const clean=line.replace(/^\s*(?:[\u2022*–-]|\d{1,4}[.)])\s+/,'').replace(/[\u0000-\u001f]/g,' ').trim()
   if(!clean)continue
   const [title,...parts]=clean.split(/\s+[—–]\s+/)
   records.push({source:'catalog',title:title.slice(0,500).toWellFormed(),author:parts.join(' — ').slice(0,320).toWellFormed()||'Автор не указан',
      percent:status==='read'?100:status==='reading'?0:undefined,marks:[]})
 }
 return records
}
export async function prepareTransfer(files,kind,signal){
 const batch=newBatch(),books=[]
 for(const file of files){
   signal.throwIfAborted()
   if(kind==='list'||sidecarName(file.name)||kind!=='folder'&&listName(file.name)){
     try{
       const data=await readList(file,signal)
       for(const record of data.records)batch.items.push({record})
       batch.skipped+=data.skipped
       batch.ignoredMarks+=data.ignoredMarks||0
     }catch(e){batch.issues.push({name:file.name,message:e instanceof SyntaxError?'Не удалось прочитать данные выгрузки.':e.message})}
   }else books.push(file)
 }
 const result=await bookFiles(books,signal)
 for(const item of result.items)batch.items.push(item)
 batch.skipped+=result.skipped
 batch.issues.push(...result.issues)
 return batch
}

// Some readers export the catalog, positions and notes in separate files.
// Join only complementary records from the same reader and source filename.
function companion(r){
 return r?.alias&&['Moon+ Reader','Librera'].includes(r.via)?r.via+'|'+norm(r.alias):null
}
function joinRecord(book,extra){
 if(!sameWork(book,extra))return false
 const active=norm(book.title)!==norm(book.alias),named=norm(extra.title)!==norm(extra.alias)
 if(active&&named&&norm(book.title)!==norm(extra.title))return false
 if(!active&&named)book.title=extra.title
 if(book.author==='Автор не указан')book.author=extra.author
 for(const k of ['format','year','page','chapter','paragraph'])book[k]??=extra[k]
 if(extra.percent!=null)book.percent=Math.max(book.percent??0,extra.percent)
 const known=new Set(book.marks.map(m=>JSON.stringify(m)))
 for(const m of extra.marks){
   const key=JSON.stringify(m)
   if(!known.has(key)){known.add(key);book.marks.push(m)}
 }
 return true
}
export function appendBatch(draft,batch){
 const seen=new Set(draft.items.filter(i=>i.record).map(i=>key(i.record)))
 const companions=new Map()
 const index=item=>{
   const k=companion(item.record)
   if(k)companions.set(k,companions.has(k)?null:item)
 }
 for(const item of draft.items)index(item)
 let picked=draft.items.filter(i=>i.checked).length
 for(const item of batch.items){
   if(item.record){
     const id=key(item.record)
     if(seen.has(id)){draft.skipped++;continue}
     seen.add(id)
     const target=companions.get(companion(item.record))
     if(target&&joinRecord(target.record,item.record)){delete target.existing;continue}
     index(item)
   }
   item.checked=picked++<1000
   draft.items.push(item)
 }
 draft.issues.push(...batch.issues)
 draft.skipped+=batch.skipped
 draft.ignoredMarks+=batch.ignoredMarks
}
const key=r=>JSON.stringify([r.source,r.via,norm(r.title),norm(r.author),r.alias,r.percent,r.chapter,r.page,r.paragraph,r.marks])
const itemName=i=>i.record?.title||i.name

export async function runTransfer(draft,signal,report){
 const result={files:0,records:0,matched:0,marks:0,duplicates:0,ignoredMarks:draft.ignoredMarks,
   skipped:draft.skipped,issues:[...draft.issues],stopped:false}
 const selected=draft.items.filter(i=>i.checked)
 const files=selected.filter(i=>!i.record)
 const records=selected.filter(i=>i.record)
 const imported=new Set()
 let index=0
 const show=i=>report(++index,selected.length,itemName(i))
 const failed=(i,e)=>result.issues.push({name:itemName(i),message:e.message||'Ошибка чтения'})
 // Copy one book at a time. An unsupported file never invalidates other books.
 for(const item of files){
   if(signal.aborted)break
   show(item)
   try{
     const file=await item.load()
     signal.throwIfAborted()
     const saved=await importFile(file,{signal,batch:true,allowTorrent:false})
     if(saved.duplicate)result.duplicates++
     else{
       imported.add(saved.book.id)
       result.files++
       if(saved.attached)result.matched++
     }
     if(saved.annotationError)result.issues.push({name:item.name,message:saved.annotationError})
     if(saved.annotations&&!signal.aborted){
       const mapped=coordinates(saved.annotations,saved.chapters)
       if(mapped.progress||mapped.marks.length){
         const [ack]=await mergeTransfers([{bookId:saved.book.id,...mapped}])
         result.marks+=ack.added
       }
     }
   }catch(e){if(!signal.aborted)failed(item,e)}
 }

 // Names, positions and marks travel separately from book bytes. Use small
 // transactions for large CSV exports. Retry a rejected batch row by row.
 const pool=workIndex(library().map(book=>({...book}))),pending=[]
 let bytes=0
 async function submit(rows){
   if(!rows.length||signal.aborted)return
   try{
     const saved=await mergeTransfers(rows.map(r=>r.entry))
     for(const [i,ack] of saved.entries()){
       result.marks+=ack.added
       if(ack.created)result.records++
       else if(ack.advanced||ack.added||imported.has(ack.book.id))result.matched++
       else if(!rows[i].continuation)result.duplicates++
     }
   }catch(e){
     if(rows.length>1&&e.status>=400&&e.status<500){
       for(const row of rows)await submit([row])
     }else for(const row of rows)failed(row.item,e)
   }
 }
 const flush=async()=>{
   const rows=pending.splice(0)
   bytes=0
   await submit(rows)
 }
 for(const item of records){
   if(signal.aborted)break
   show(item)
   try{
     const r=item.record
     if(r.alias)r.fileTag=await fileTag(r.alias,true)
     let book=pool.find(r)
     const chapters=book&&downloads.has(book.id)?await localChapters(book):undefined
     if(!book){
       book={id:localId('list'),source:r.source,title:r.title,author:r.author,year:r.year,format:r.format,fileTag:r.fileTag}
       pool.add(book)
     }
     const {progress,marks}=coordinates(r,chapters)
     result.ignoredMarks+=r.marks.length-marks.length
     const entry=isList(book)?{book}:{bookId:book.id}
     if(book.author==='Автор не указан'&&r.author!=='Автор не указан'&&(book.source==='file'||isList(book))){
       // Update only our index copy so different authors of same-title works
       // cannot both be assigned to an initially anonymous local file.
       entry.author=book.author=r.author
     }
     if(progress)entry.progress=progress
     // A single heavily annotated title may span several bounded requests.
     for(let start=0;start<Math.max(1,marks.length);start+=64){
       const part={...entry,marks:marks.slice(start,start+64)}
       const length=new TextEncoder().encode(JSON.stringify(part)).byteLength
       if(bytes+length>480000||pending.length>=30)await flush()
       if(signal.aborted)break
       pending.push({entry:part,item,continuation:start>0})
       bytes+=length+1
     }
   }catch(e){failed(item,e)}
 }
 await flush()
 result.stopped=signal.aborted
 return result
}
