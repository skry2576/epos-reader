import {importBookFile,mobiBook} from './fileimport.js'
import {importPdf} from './pdf.js'
import {bookEntries,bookName,extension,MAX_BOOK,MAX_ARCHIVE,MAX_TORRENT} from './formats.js'
import {torrentInfo} from './torrent.js'
import {archive} from './zip.js'
import {decoder} from './worker.js'
import {epubNotes} from './reader-exports.js'

const sig=bytes=>new TextDecoder().decode(bytes)
const bytes=async file=>new Uint8Array(await file.arrayBuffer())
const large=()=>{throw Error('Выберите книгу до 64 МБ или архив ZIP до 256 МБ.')}
const noBook=()=>{throw Error('Нет поддерживаемых книг до 64 МБ. Выберите другой файл.')}
const bad=()=>{throw Error('Не удалось распознать формат книги. Проверьте файл.')}
const imageName=/\.(?:jpe?g|png|webp|avif)$/i

export async function bookResponse(res,signal,report){
 if(!res.ok){
   const data=await res.json().catch(()=>null)
   throw Error(data?.error||'Источник не смог передать книгу.')
 }
 const mime=res.headers.get('content-type')||''
 if(/text\/html|application\/json/i.test(mime))throw Error('Вместо книги получена страница сайта.')
 const total=Number(res.headers.get('content-length'))
 if(total>MAX_BOOK){await res.body.cancel();large()}
 const chunks=[]
 let received=0,last=0
 for await (const part of res.body){
   signal?.throwIfAborted()
   if((received+=part.length)>MAX_BOOK)large()
   chunks.push(part)
   if(total&&Date.now()-last>=300){
     report?.('Скачиваю книгу · '+Math.min(100,Math.round(received/total*100))+'%',received)
     last=Date.now()
   }
 }
 if(!received)throw Error('Источник вернул пустой файл.')
 return new Blob(chunks,{type:mime.split(';')[0]})
}

async function selected(items,choose,options){
 if(!items.length)noBook()
 if(!choose){
   if(items.length>1)throw Error('В архиве несколько книг. Откройте архив с устройства и выберите нужную.')
   return items[0]
 }
 if(items.length===1&&!options.torrent)return items[0]
 const picked=await choose(items,options)
 if(!items.includes(picked))throw Error('Файл не выбран.')
 return picked
}
async function readTorrent(file,options){
 const {signal,choose,report,term}=options
 if(file.size>MAX_TORRENT)throw Error('Файл .torrent больше 4 МБ.')
 const torrent=torrentInfo(await bytes(file))
 const peers=!torrent.private&&torrent.trackers.length>0
 if(!peers&&!torrent.seeds.length)throw Error('В раздаче нет доступного трекера или веб-источника.')
 const book=await selected(bookEntries(torrent.books,term),choose,{torrent:true,peers,root:torrent.root})
 signal?.throwIfAborted()
 report?.('Ищу части книги в раздаче…')
 const url='/api/torrent?index='+book.index+(peers?'&peers=1':'')
 const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/x-bittorrent','X-Epos-Download':'1'},body:file,
   signal:signal?AbortSignal.any([signal,AbortSignal.timeout(98000)]):AbortSignal.timeout(98000)})
 const data=await bookResponse(res,signal,report)
 const item=new File([data],book.name.split('/').at(-1))
 const result=await parseBook(item,{...options,allowTorrent:false})
 return {...result,download:result.original}
}

export async function fileKind(file){
 const ext=extension(file.name)
 const header=await bytes(file.slice(0,4096))
 const signature=sig(header)
 if(signature.slice(0,1024).includes('%PDF-'))return 'pdf'
 if(signature.startsWith('AT&TFORM'))return 'djvu'
 if(signature.startsWith('PK\u0003\u0004'))return 'zip'
 if(signature.startsWith('{\\rtf'))return 'rtf'
 if(sig(header.subarray(60,68))==='BOOKMOBI')return 'mobi'
 if(/<(?:\w+:)?FictionBook(?:\s|>)/i.test(signature))return 'fb2'
 if(/^\s*(?:<!DOCTYPE\s+html[^>]*>\s*)?<html[\s>]/i.test(signature))return 'html'
 if(ext==='torrent'||/^d\d{1,3}:(?:announce|comment|info|created by|url-list|encoding|creation date)/.test(signature))return 'torrent'
 return ext
}

function pageBook(file,kind,pages,images){
 const title=bookName(file.name)
 return {title,author:'Автор не указан',chapters:[{title,kind,file,images,pages}]}
}
export async function parseBook(file,options={}){
 const {signal,report,choose,term,depth=0,allowTorrent=true}=options
 signal?.throwIfAborted()
 if(!file?.size)throw Error('Файл пуст.')
 if(file.size>MAX_ARCHIVE)large()
 let kind=await fileKind(file)
 if(kind==='torrent'){
   if(!allowTorrent||depth)throw Error('Откройте файл .torrent отдельно.')
   return readTorrent(file,options)
 }
 let zip,parsed
 if(kind==='zip'){
   if(depth>2)throw Error('Слишком много вложенных архивов.')
   report?.('Проверяю содержимое…')
   zip=archive(await bytes(file))
   if(zip.has('META-INF/container.xml'))kind='epub'
   else if(zip.has('word/document.xml'))kind='docx'
   else if(zip.has('content.xml')&&zip.has('META-INF/manifest.xml'))kind='odt'
   else{
     const entries=bookEntries(zip.files,term)
     const images=zip.files.filter(f=>imageName.test(f.name)&&!/(^|\/)(?:__MACOSX\/|\.)/.test(f.name)&&f.size>0)
        .map(f=>f.name).sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}))
     if(images.length&&(!entries.length||extension(file.name)==='cbz')){
       if(images.length>3000||file.size>MAX_BOOK)large()
       kind='cbz';parsed=pageBook(file,kind,images.length,images)
     }else{
       const selectedFile=await selected(entries,choose,{root:file.name})
       signal?.throwIfAborted()
       report?.('Извлекаю книгу…')
       const data=await zip(selectedFile.name,MAX_BOOK)
       const child=new File([data],selectedFile.name.split('/').at(-1))
       return parseBook(child,{...options,depth:depth+1,allowTorrent:false})
     }
   }
 }
 if(file.size>MAX_BOOK)large()
 signal?.throwIfAborted()
 report?.('Открываю книгу…')
 if(kind==='pdf')parsed=await importPdf(file,report,{scans:true,signal})
 if(['mobi','azw3','azw','prc','djvu','djv'].includes(kind)){
   const worker=decoder()
   try{
     if(['djvu','djv'].includes(kind)){
       kind='djvu'
       const pages=await worker.run({mode:'djvu',file},signal)
       parsed=pageBook(file,kind,pages)
     }else{
       parsed=mobiBook(file,await worker.run({mode:'mobi',file},signal))
       kind=['azw','azw3','prc'].includes(extension(file.name))?extension(file.name):'mobi'
     }
   }finally{worker.close()}
 }
 if(!parsed){
   if(!kind||kind==='cbz'||kind==='zip'||kind==='docx'&&!zip||kind==='odt'&&!zip)bad()
   parsed=await importBookFile(file,kind,zip)
 }
 signal?.throwIfAborted()
 if(kind==='epub'&&options.batch&&zip?.has('META-INF/calibre_bookmarks.txt')){
   try{parsed.annotations=await epubNotes(zip)}
   catch{parsed.annotationError='Не удалось прочитать закладки Calibre внутри EPUB.'}
 }
 return {...parsed,format:kind,original:file}
}
