import {createHash} from 'node:crypto'
import {torrentInfo} from '../web/lib/torrent.js'
import {MAX_TORRENT,MAX_BOOK} from '../web/lib/formats.js'
import {timed,webBytes,limitedBody} from './network.mjs'
import {fromPeers} from './peers.mjs'

export const sha1=buffer=>createHash('sha1').update(buffer).digest()
const archiveHost=url=>url.protocol==='https:'&&(url.hostname==='archive.org'||url.hostname.endsWith('.archive.org'))

export function fileURL(torrent,file,seed){
 const url=new URL(seed)
 if(url.hostname.endsWith('.archive.org'))url.protocol='https:'
 if(torrent.multi||url.pathname.endsWith('/')){
   const names=torrent.multi?[torrent.root,...file.name.split('/')]:[torrent.root]
   if(!url.pathname.endsWith('/'))url.pathname+='/'
   url.pathname+=names.map(encodeURIComponent).join('/')
 }
 return url
}
export function checkPiece(torrent,index,data){
 const expected=torrent.pieces.subarray(index*20,index*20+20)
 if(!sha1(data).equals(expected))throw Error('Данные не совпадают с контрольной суммой раздачи.')
}

// BEP 19. Collect only the chosen file, plus the edges of any shared pieces
// needed for verification. A publisher-provided individual checksum allows
// fetching just the book, without any part of its neighbours.
export async function fromWebSeed(torrent,book,seed,{signal,hash,fetchBytes=webBytes,hosts}={}){
 const {pieceSize,total}=torrent
 const first=hash?book.start:Math.floor(book.start/pieceSize)*pieceSize
 const end=hash?book.start+book.size:Math.min(Math.ceil((book.start+book.size)/pieceSize)*pieceSize,total)
 const spans=torrent.files.filter(f=>f.size>0&&f.start<end&&f.start+f.size>first)
 if(spans.length>16||end-first>MAX_BOOK+16*1024*1024)throw Error('Слишком много перекрывающихся файлов в раздаче.')
 const output=Buffer.alloc(end-first)
 for(const file of spans){
   signal?.throwIfAborted()
   if(file.padding)continue
   const start=Math.max(0,first-file.start)
   const stop=Math.min(file.size,end-file.start)
   const range=start||stop<file.size?[start,stop-1]:undefined
   const part=await fetchBytes(fileURL(torrent,file,seed),{range,limit:stop-start,signal,hosts})
   if(part.length!==stop-start)throw Error('Получен неполный файл.')
   output.set(part,file.start+start-first)
 }
 if(hash){
   if(sha1(output).toString('hex')!==hash)throw Error('Контрольная сумма файла не совпадает.')
 }else{
   for(let i=first;i<end;i+=pieceSize)checkPiece(torrent,i/pieceSize,output.subarray(i-first,i-first+pieceSize))
 }
 return output.subarray(book.start-first,book.start-first+book.size)
}

export async function getTorrentBook(torrent,index,{signal,hash,trusted=false,allowPeers=false}={}){
 const book=torrent.books.find(f=>f.index===index)
 if(!book||!book.size||book.size>MAX_BOOK)throw Error('Выберите поддерживаемую книгу из раздачи.')
 const seeds=torrent.seeds.slice(0,3)
 let error
 for(const seed of seeds){
   signal.throwIfAborted()
   try{
     const bytes=await fromWebSeed(torrent,book,seed,{signal:timed(signal,16000),hash,hosts:trusted?archiveHost:undefined})
     return {book,bytes,transport:'webseed'}
   }catch(e){error=e}
 }
 if(allowPeers&&!torrent.private&&(torrent.trackers.length||torrent.peers?.length)){
   const bytes=await fromPeers(torrent,book,signal,checkPiece)
   return {book,bytes,transport:'peer'}
 }
 throw error||Error(torrent.private?'Закрытая раздача требует отдельного доступа.':'У раздачи нет доступных источников.')
}

export async function archiveTorrent(identifier,entry,signal){
 if(!/^[a-z\d][a-z\d._-]{0,99}$/i.test(identifier)||!/^[\da-f]{40}$/.test(entry.sha1))throw Error('Некорректные данные архива.')
 const url='https://archive.org/download/'+identifier+'/'+identifier+'_archive.torrent'
 const torrent=torrentInfo(await webBytes(url,{limit:MAX_TORRENT,signal,hosts:archiveHost}))
 if(torrent.root!==identifier)throw Error('Издание не соответствует каталогу.')
 const file=torrent.books.find(f=>f.name===entry.name&&f.size===Number(entry.size))
 if(!file)throw Error('В раздаче не найден нужный формат.')
 return getTorrentBook(torrent,file.index,{signal,hash:entry.sha1,trusted:true})
}

export function sendBytes(res,bytes,transport){
 res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,'X-Book-Transport':transport,
   'Content-Disposition':'attachment','Cache-Control':'private, no-store'})
 res.end(bytes)
}

let running=0
export function localRequest(req){
 const origin=URL.parse(req.headers.origin||'')
 return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&!!origin&&
   origin.host===req.headers.host&&['127.0.0.1','localhost','[::1]'].includes(origin.hostname)&&
   req.headers['x-epos-download']==='1'
}
export async function localTorrent(req,res,url,json){
 if(!localRequest(req)||req.headers['content-type']!=='application/x-bittorrent')
   return json({error:'Раздачу можно открыть через локальный сервер читалки.'},403)
 if(running>=2)return json({error:'Дождитесь завершения текущих загрузок.'},429)
 const index=url.searchParams.get('index')
 if(!/^\d{1,5}$/.test(index)||Number(req.headers['content-length'])>MAX_TORRENT)
   return json({error:'Проверьте файл раздачи и номер книги.'},400)
 const controller=new AbortController()
 res.once('close',()=>controller.abort())
 running++
 try{
   const torrent=torrentInfo(await limitedBody(req,MAX_TORRENT))
   const result=await getTorrentBook(torrent,+index,{signal:timed(controller.signal,90000),allowPeers:url.searchParams.get('peers')==='1'})
   if(!res.destroyed)sendBytes(res,result.bytes,result.transport)
 }catch(e){
   if(!res.destroyed)json({error:e.message&&/^[А-ЯЁ]/.test(e.message)?e.message:'Не удалось получить книгу. Проверьте доступность раздачи.'},422)
 }finally{running--}
}
