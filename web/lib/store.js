import {WikiBooks, wikiFor} from './wikibooks.js'
import {toast} from './ui.js'
import {isList,fingerprint,fileTag,findWork,coordinates} from './transfer.js'
import {hasText,languages,isTorrent} from './rank.js'
import {parseBook,bookResponse} from './import.js'
import {renewEdition} from './acquire.js'
import {prepareScan} from './scan.js'
import {readPushdom} from './pushdom.js'

export const books = new Map()
export const state={library:[],progress:{},settings:{},bookmarks:[]}
export const downloads=new Set(JSON.parse(localStorage.getItem('epos.offline')||'[]'))
export const saveOfflineIndex=()=>localStorage.setItem('epos.offline',JSON.stringify([...downloads]))
// Imported books have labels too, but only the API lists searchable providers.
export const searchSources=new Set(),downloadableSources=new Set(),torrentSources=new Set()
export const labels={sample:'Викитека',wiki:'Викитека',file:'Мой файл',catalog:'Импорт списка',goodreads:'Goodreads',readera:'ReadEra'}
export const saved = id => state.library.some(b=>b.id===id)
export const readable = hasText
export const getBook = id => books.get(id)
export const library = () => state.library.map(b=>books.get(b.id) || b)
export async function api(path, method='GET', data) {
 const response=await fetch('/api/'+path,{method, headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined,keepalive:method!=='GET'&&path!=='transfer',signal:AbortSignal.timeout(path==='transfer'?30000:8000)})
  .catch(()=>{throw Error('Нет связи с библиотекой. Попробуйте позже.')})
 const json=await response.json()
 if (!response.ok) throw Object.assign(Error(json.error || 'Не удалось сохранить изменения'),{status:response.status})
 return json
}
export async function startStore(){
 let data,sources
 try{
   ;[data,sources]=await Promise.all([api('state'), api('sources')])
   localStorage.setItem('epos.sources',JSON.stringify(sources))
 }catch(error){
   if(!localStorage.getItem('epos.state'))throw error
   data=JSON.parse(localStorage.getItem('epos.state'))
   sources=JSON.parse(localStorage.getItem('epos.sources')||'[]')
   toast('Чтение без сети')
 }
 Object.assign(state,data)
 state.settings.language||='ru'
 searchSources.clear()
 downloadableSources.clear()
 torrentSources.clear()
 for(const p of sources){
   searchSources.add(p.id)
   labels[p.id]=p.label
   if(p.downloads)downloadableSources.add(p.id)
   if(p.torrent)torrentSources.add(p.id)
 }
 // An offline import precedes its reading position, including after reload.
 for(const [key,book] of changes)if(key==='library/'+book.id)
   state.library=[book,...state.library.filter(row=>row.id!==book.id)]
 for(const b of state.library)books.set(b.id,b)
 for(const [key,value] of changes){
   if(key==='settings')Object.assign(state.settings,value)
   else if(key.startsWith('library/'))continue
   else if(key.startsWith('progress/')&&saved(key.slice(9)))state.progress[key.slice(9)]=value
   else changes.delete(key)
 }
 snapshot()
 window.addEventListener('online',sync)
 window.addEventListener('focus',sync)
 sync()
}
export function snapshot(){
 try{localStorage.setItem('epos.state',JSON.stringify(state))}catch{ /* State is still stored by the API. */ }
}
async function saveMetadata(book,local){
 const key='library/'+book.id
 if((globalThis.EposAndroid||navigator.onLine!==false)&&!changes.has(key)){
   try{return await api('library','POST',book)}
   catch(e){if(!local||e.status&&e.status<500)throw e}
 }
 if(!local)throw Error('Нет связи с библиотекой. Попробуйте позже.')
 // Files and chapter data remain in IndexedDB. Only the shelf entry is queued.
 const copy={...book}
 changes.set(key,copy)
 persistChanges()
 if((globalThis.EposAndroid||navigator.onLine)&&!syncing){clearTimeout(retry);retry=setTimeout(sync,30000)}
 return copy
}
export async function addBook(book,local=false) {
 if(saved(book.id))return
 const savedBook=await saveMetadata(book,local)
 state.library=[savedBook,...state.library.filter(b=>b.id!==book.id)]
 snapshot()
}
export async function removeBook(id) {
 await api('library/'+id,'DELETE')
 state.library=state.library.filter(b=>b.id!==id)
 state.bookmarks=state.bookmarks.filter(b=>b.bookId!==id)
 delete state.progress[id]
 changes.delete('progress/'+id)
 changes.delete('library/'+id)
 persistChanges()
 recent.delete(id)
 if(downloads.has(id)||books.get(id)?.source==='file') {
   await fileStore('delete', id)
   downloads.delete(id);saveOfflineIndex()
   if(books.get(id)?.source==='file')books.delete(id)
 }
 snapshot()
}
// Retain just the latest position per book, even across an offline reload.
const changes=new Map(JSON.parse(localStorage.getItem('epos.pending')||'[]'))
let syncing=false,retry
function persistChanges(){
 try{localStorage.setItem('epos.pending',JSON.stringify([...changes]))}catch{}
}
async function sync(){
 if(syncing||(!globalThis.EposAndroid&&!navigator.onLine)||!changes.size)return
 syncing=true
 clearTimeout(retry)
 try{
   while(changes.size){
     const [path,value]=changes.entries().next().value
     try{
       if(path.startsWith('library/'))await api('library','POST',value)
       else await api(path,path==='settings'?'PATCH':'PUT',value)
     }
     catch(e){
       if(![400,404].includes(e.status)){
         retry=setTimeout(sync,30000)
         break
       }
       toast(e.message)
     }
     if(changes.get(path)===value)changes.delete(path)
     persistChanges()
   }
 }finally{syncing=false}
}
function enqueue(path,value){
 changes.set(path,value)
 persistChanges()
 snapshot()
 return sync()
}
export function savePrefs(change){
 Object.assign(state.settings,change)
 return enqueue('settings',{...changes.get('settings'),...change})
}
export function progress(id,pos) {
 const {chapter,offset,percent}=pos
 state.progress[id]={chapter,offset,percent,updatedAt:Date.now()}
 return enqueue('progress/'+id,state.progress[id])
}
export async function addMark(id,pos,quote) {
 const record=await api('bookmarks','POST',{bookId:id,...pos,quote:quote.slice(0,180)})
 state.bookmarks.unshift(record)
 snapshot()
}
export async function removeMark(id) {
 await api('bookmarks/'+id,'DELETE')
 state.bookmarks=state.bookmarks.filter(b=>String(b.id)!==String(id))
 snapshot()
}
function fileStore(action,id,chapters) {
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('epos-files',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('texts')
  req.onerror=()=>reject(Error('Браузер не разрешил сохранить файл'))
  req.onsuccess=()=>{
   const db=req.result
   const tx=db.transaction('texts',action==='get'?'readonly':'readwrite')
   const store=tx.objectStore('texts')
   const op=action==='put'?store.put(chapters,id):store[action](id)
   tx.oncomplete=()=>{db.close();resolve(op.result)}
   tx.onabort=()=>{db.close();reject(Error('Не удалось сохранить файл на устройстве'))}
  }
 })
}
export async function setBookLanguage(book,language){
 const updated=await saveMetadata({...book,language},downloads.has(book.id))
 Object.assign(book,updated)
 Object.assign(state.library.find(b=>b.id===book.id),updated)
 snapshot()
}
export const localId=(prefix='file')=>prefix+'-'+Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
export async function importFile(file,options={}){
 const {title,author,language,format,chapters,download,original,annotations,annotationError}=await parseBook(file,options)
 const code=String(language||'').toLowerCase().split(/[_-]/)[0]
 const preferred=state.settings.language==='all'?undefined:state.settings.language
 const book={title,author,id:localId(),format,source:'file',complete:true,
   language:code!=='all'&&Object.hasOwn(languages,code)?code:preferred,
   fileHash:await fingerprint(original||file),fileTag:await fileTag(original?.name||file.name)}
 options.signal?.throwIfAborted()
 const existing=library()
 const duplicate=book.fileHash&&existing.find(b=>b.fileHash===book.fileHash&&downloads.has(b.id))
 if(duplicate){
   if(options.attach)throw Error('Этот файл уже есть на полке как «'+duplicate.title+'».')
   return {book:duplicate,chapters,duplicate:true,annotations,annotationError}
 }
 const matched=options.attach||findWork(book,existing)
 if(matched&&isList(matched)){
   if(options.attach&&!options.confirmed)return {candidate:book,chapters}
   const attached=await attachFile(matched,book,chapters)
   return {book:attached,download,chapters,attached:true,annotations,annotationError}
 }
 // Legacy installations had no content fingerprint. Check the actual stored
 // text before treating two identically named books as the same file.
 if(options.batch&&matched?.source==='file'&&!matched.fileHash&&matched.format===format&&downloads.has(matched.id)){
   const old=await fileStore('get',matched.id)
   if(old?.length===chapters.length&&!chapters[0].kind&&old.every((c,i)=>c.title===chapters[i].title
      &&c.paragraphs?.join('\n')===chapters[i].paragraphs.join('\n')))return {book:matched,chapters,duplicate:true,annotations,annotationError}
 }
 if(options.batch&&state.library.length>=1000)throw Error('На полке уже 1000 книг.')
 options.signal?.throwIfAborted()
 await downloadBook(book,chapters)
 books.set(book.id,book)
 if(!options.batch)remember(book.id,chapters)
 return {book,download,chapters,annotations,annotationError}
}

export async function mergeTransfers(entries){
 const {results}=await api('transfer','POST',{entries})
 const changesById=new Map()
 for(const result of results){
   const {book,marks,progress:point}=result
   const row=state.library.findIndex(b=>b.id===book.id)
   if(row===-1)state.library.unshift(book)
   else state.library[row]=book
   books.set(book.id,book)
   if(point&&!changes.has('progress/'+book.id))state.progress[book.id]=point
   for(const mark of marks)changesById.set(mark.id,mark)
 }
 if(changesById.size)state.bookmarks=[...[...changesById.values()].reverse(),...state.bookmarks.filter(m=>!changesById.has(m.id))]
 snapshot()
 return results
}
export async function attachFile(listing,input,chapters){
 if(!isList(listing)||!isList(getBook(listing.id)))throw Error('К карточке уже добавлен файл.')
 const id=listing.id
 const book={id,source:'file',complete:true,format:input.format,language:input.language||listing.language,
   title:listing.title,author:listing.author==='Автор не указан'?input.author:listing.author,
   year:listing.year||input.year,fileHash:input.fileHash,fileTag:input.fileTag||listing.fileTag}
 const savedPoint=state.progress[id]
 const record={...savedPoint,format:listing.format,marks:state.bookmarks.filter(m=>m.bookId===id)}
 const mapped=coordinates(record,chapters)
 // Captions are already on the shelf. Sending just positions also lets a
 // book with thousands of long notes fit in one atomic attach request.
 mapped.marks=mapped.marks.map(({id,chapter,offset,percent,locator})=>({id,chapter,offset,percent,locator}))
 if(mapped.progress&&savedPoint&&!savedPoint.locator?.withoutPercent)mapped.progress.percent=savedPoint.percent
 await fileStore('put',id,chapters)
 let result
 try{
   ;[result]=await mergeTransfers([{book,...mapped}])
 }catch(e){
   if(e.status&&e.status<500)await fileStore('delete',id)
   throw e
 }
 downloads.add(id);saveOfflineIndex()
 if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{})
 remember(id,chapters)
 return result.book
}
export async function saveAcquired(book,chapters){
 const existing=book.complete!==false&&!saved(book.id)&&findWork(book,library())
 if(existing&&isList(existing))return attachFile(existing,book,chapters)
 await downloadBook(book,chapters)
 return book
}
export async function localChapters(book){
 if(downloads.has(book.id)||book.source==='file')return knownChapters(book.id)||await fileStore('get',book.id)
}
const recent=new Map()
const originals=new WeakMap()
export const originalFile=chapters=>chapters[0].file||originals.get(chapters)
export function knownChapters(id){
 return recent.get(id)
}
export async function downloadBook(book,chapters){
 await fileStore('put',book.id,chapters)
 try { await addBook(book,true) } catch(err){await fileStore('delete',book.id);throw err}
 downloads.add(book.id);saveOfflineIndex()
 if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{})
}
export async function loadChapters(book,signal,report,query){
 const {id,source}=book
 if(knownChapters(id)) return knownChapters(id)
 if(downloads.has(id)){
   const data=await fileStore('get',id)
   if(data?.length){remember(id,data);return data}
   downloads.delete(id);saveOfflineIndex()
 }
 let chapters
 if(source==='wiki') chapters=await wikiFor(book.id.match(/^wiki-([a-z]{2})-/)?.[1]).read(book,signal,report)
 else if(source==='sample') {
    const hits=await WikiBooks.search(book.title,signal)
    const hit=hits.find(x=>x.title===book.title&&book.author.includes(x.author))
    if(hit){book.url=hit.url; chapters=await WikiBooks.read(hit,signal,report)}
 }
 else if(source==='file') chapters=await fileStore('get',id)
 else if(source==='pushdom'){
   const file=await readPushdom(book.readUrl,AbortSignal.any([signal,AbortSignal.timeout(22000)]))
   chapters=(await parseBook(file,{signal,report})).chapters
 }
 else if(book.readUrl){
   const timeout=book.readUrl.startsWith('/api/files/')?75000:30000
   const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(timeout)])
   const torrent=isTorrent(book)&&book.readUrl.startsWith('/api/files/')
   if(torrent)report?.('Получаю книгу из раздачи…')
   const receive=()=>fetch(book.readUrl,{signal:requestSignal,credentials:'same-origin',
     ...(torrent?{method:'POST',headers:{'X-Epos-Download':'1'}}:{})})
   let res=await receive()
   if(res.status===410&&book.readUrl.startsWith('/api/files/')){
     await res.body?.cancel()
     report?.('Проверяю, доступна ли прежняя копия…')
     if(!await renewEdition(book,query,requestSignal))throw Error('Эта копия больше недоступна. Обновите поиск.')
     report?.(torrent?'Получаю книгу из раздачи…':'Скачиваю книгу…')
     res=await receive()
   }
   const blob=await bookResponse(res,requestSignal,report)
   const file=new File([blob],book.title+'.'+book.format,{type:blob.type})
   const parsed=await parseBook(file,{signal,report,allowTorrent:false})
   chapters=parsed.chapters
   if(book.readUrl.endsWith('_djvu.txt')||book.source==='iatorrent'&&book.format==='txt')chapters=prepareScan(chapters)
   if(['epub','fb2','pdf','djvu','cbz','mobi','azw3','azw','prc','docx','odt','rtf'].includes(parsed.format)){
     // A magnet may advertise several formats. Use the detected file type.
     const original=parsed.original
     book.format=parsed.format
     originals.set(chapters,original.name.toLowerCase().endsWith('.'+parsed.format)?original:
       new File([original],book.title+'.'+parsed.format,{type:original.type}))
   }
 }
 if(!chapters?.length) throw Error(source==='file'?'Файл отсутствует в этом браузере. Импортируйте его повторно.':'Текст недоступен. Откройте страницу издания.')
 book.complete=!chapters[0].title.startsWith('Отрывок · ')
 if(book.complete)remember(id,chapters)
 return chapters
}
function remember(id,chapters){
 if(recent.size>=4) recent.delete(recent.keys().next().value)
 recent.set(id,chapters)
}
