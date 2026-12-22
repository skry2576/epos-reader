import net from 'node:net'
import dgram from 'node:dgram'
import {once} from 'node:events'
import {randomBytes, createHash} from 'node:crypto'
import bencode from 'bencode'
import Wire from 'bittorrent-protocol'
import metadata from 'ut_metadata'
import {torrentInfo} from '../web/lib/torrent.js'
import {MAX_TORRENT} from '../web/lib/formats.js'
import {publicAddress,resolvePublic,timed,webBytes} from './network.mjs'
import {publicMagnetPeers} from './public-magnet.mjs'

// Outbound, download-only TCP. No listening port, port mapping or seeding.
// Only vetted public magnets opt in to a read-only DHT lookup on download.
const tcpPort=()=>49152+randomBytes(2).readUInt16BE()%16384
function peerList(peers){
 const result=[]
 if(Array.isArray(peers)){
   for(const record of peers.slice(0,60)){
     if(record?.ip instanceof Uint8Array)result.push({ip:Buffer.from(record.ip).toString(),port:record.port})
   }
 }else if(peers instanceof Uint8Array){
   const data=Buffer.from(peers)
   for(let i=0;i+6<=data.length&&i<360;i+=6)result.push({ip:data.subarray(i,i+4).join('.'),port:data.readUInt16BE(i+4)})
 }
 return result.filter(({ip,port})=>publicAddress(ip)&&Number.isInteger(port)&&port>=1024&&port<=65535)
}

const encoded=bytes=>[...bytes].map(x=>'%'+x.toString(16).padStart(2,'0')).join('')
export async function httpAnnounce(url,{hash,id,left,port},signal,get=webBytes){
 const endpoint=new URL(url)
 const suffix='info_hash='+encoded(hash)+'&peer_id='+encoded(id)+'&uploaded=0&downloaded=0&left='+left+
  '&port='+port+'&compact=1&numwant=30'
 endpoint.search+=endpoint.search?'&'+suffix:'?'+suffix
 const response=await get(endpoint,{signal,tracker:true,limit:64*1024,redirects:0})
 return peerList(bencode.decode(response).peers)
}
async function udpAnnounce(url,{hash,id,left,port},signal){
 const target=new URL(url)
 const trackerPort=Number(target.port)
 if(!Number.isInteger(trackerPort)||(trackerPort<1024&&![80,443].includes(trackerPort))||trackerPort>65535||target.username||target.password)throw Error('Некорректный трекер.')
 const ip=await resolvePublic(target.hostname,signal)
 const socket=dgram.createSocket('udp4')
 // Errors during an exchange also reject its once(). Ignore any late ICMP
 // error that arrives after cancellation, while the socket is closing.
 socket.on('error',()=>{})
 try{
   const connected=once(socket,'connect',{signal})
   socket.connect(trackerPort,ip)
   await connected
   async function exchange(packet,action,minimum){
     const transaction=randomBytes(4)
     packet.writeUInt32BE(action,8)
     transaction.copy(packet,12)
     const reply=once(socket,'message',{signal})
     socket.send(packet)
     const [bytes]=await reply
     if(bytes.length<minimum||bytes.readUInt32BE()!==action||!bytes.subarray(4,8).equals(transaction))throw Error('Нет ответа трекера.')
     return bytes
   }
   const connect=Buffer.alloc(16)
   connect.writeBigUInt64BE(0x41727101980n)
   const connection=await exchange(connect,0,16)
   const announce=Buffer.alloc(98)
   connection.copy(announce,0,8,16)
   hash.copy(announce,16); id.copy(announce,36)
   announce.writeBigUInt64BE(BigInt(left),64)
   randomBytes(4).copy(announce,88)
   announce.writeUInt32BE(30,92); announce.writeUInt16BE(port,96)
   const list=await exchange(announce,1,20)
   return peerList(list.subarray(20))
 }finally{socket.close()}
}

export async function discover(torrent,identity,signal,announce,lookup=publicMagnetPeers){
 const unique=new Map()
 const done=new AbortController()
 const enough=Promise.withResolvers()
 const watch=timed(AbortSignal.any([done.signal,signal]),6000)
 function collect(peers){
   for(const peer of peers)unique.set(peer.ip+':'+peer.port,peer)
   if(unique.size>=6)enough.resolve()
 }
 const jobs=torrent.trackers.filter(s=>{
   const u=URL.parse(s)
   return u&&/^(?:https?|udp):$/.test(u.protocol)&&u.hostname.includes('.')&&!/(?:\.local|\.invalid|\.localhost|\.internal|\.test)\.?$/i.test(u.hostname)
 }).slice(0,6).map(async tracker=>{
   const request=announce||(/^udp:/i.test(tracker)?udpAnnounce:httpAnnounce)
   collect(await request(tracker,identity,watch))
 })
 if(torrent.publicMagnet===true&&!torrent.private&&!torrent.trackers.length)jobs.push(lookup(identity.hash,watch).then(collect))
 try{
   // A full first wave should not wait for an unrelated, unavailable tracker.
   await Promise.race([Promise.allSettled(jobs),enough.promise])
   signal.throwIfAborted()
   return [...unique.values()].slice(0,12)
 }finally{done.abort()}
}

function block(wire,index,offset,size){
 return new Promise((resolve,reject)=>wire.request(index,offset,size,(err,bytes)=>{
   if(err||bytes?.length!==size)return reject(Error('Неполный блок.'))
   resolve(bytes)
 }))
}
async function readPiece(wire,index,size){
 const bytes=Buffer.alloc(size)
 const blockSize=16384
 for(let start=0;start<size;start+=blockSize*8){
   const jobs=[]
   for(let offset=start;offset<Math.min(size,start+blockSize*8);offset+=blockSize){
     jobs.push(block(wire,index,offset,Math.min(blockSize,size-offset)).then(data=>bytes.set(data,offset)))
   }
   await Promise.all(jobs)
 }
 return bytes
}

const progressEvents=new WeakMap()
function changesFor(active){
 if(!progressEvents.has(active))progressEvents.set(active,new EventTarget())
 return progressEvents.get(active)
}
// Some peers unchoke before announcing their pieces. Also keep a spare peer
// available while somebody else is fetching the last shared piece.
function waitForPiece(wire,progress,signal,timeout){
 signal.throwIfAborted()
 return new Promise((resolve,reject)=>{
   const events=['have','have-all','bitfield']
   function cleanup(){
     clearTimeout(timer)
     for(const event of events)wire.removeListener(event,changed)
     progress.removeEventListener('progress',changed)
     signal.removeEventListener('abort',cancel)
   }
   function changed(){cleanup();resolve(true)}
   function cancel(){cleanup();reject(signal.reason)}
   const timer=setTimeout(()=>{cleanup();resolve(false)},timeout)
   for(const event of events)wire.once(event,changed)
   progress.addEventListener('progress',changed,{once:true})
   signal.addEventListener('abort',cancel,{once:true})
 })
}

// The test fixture supplies a local socket; production calls connect only for
// the validated public peer addresses returned by discover().
export async function receivePieces(socket,identity,torrent,book,needed,active,out,checkPiece,signal,connected){
 const wire=connected||new Wire()
 const deadline=timed(signal,5000)
 const stop=()=>{socket.destroy();wire.destroy()}
 const closed=new AbortController()
 const onClose=()=>{closed.abort();stop()}
 socket.on('error',onClose);wire.on('error',onClose)
 socket.once('close',onClose);wire.once('close',onClose)
 socket.setTimeout(14000,stop)
 signal.addEventListener('abort',stop,{once:true})
 wire.setTimeout(14000,true)
 let received=0
 socket.on('data',chunk=>{
   received+=chunk.length
   if(received>book.size+2*torrent.pieceSize+1024*1024)stop()
 })
 try{
   signal.throwIfAborted()
   const options={signal:AbortSignal.any([deadline,closed.signal])}
   if(!connected){
     const ready=once(wire,'handshake',options)
     socket.pipe(wire).pipe(socket)
     wire.handshake(identity.hash,identity.id)
     const [hash]=await ready
     if(hash!==identity.hash.toString('hex'))throw Error('Другая раздача.')
   }else if(wire.destroyed||socket.destroyed)throw Error('Соединение с участником прервано.')
   wire.interested()
   const progress=changesFor(active)
   const running=AbortSignal.any([signal,closed.signal])
   if(wire.peerChoking)await once(wire,'unchoke',{signal:timed(running,14000)})
   let advertisedUntil=Date.now()+2200
   while(needed.size){
     running.throwIfAborted()
     if(wire.peerChoking)await once(wire,'unchoke',{signal:timed(running,14000)})
     let index,claimed=false
     for(const i of needed){
       if(!wire.peerPieces.get(i))continue
       if(active.has(i)){claimed=true;continue}
       index=i
       break
     }
     if(index===undefined){
       const remaining=claimed?14000:advertisedUntil-Date.now()
       if(remaining<=0||!await waitForPiece(wire,progress,running,remaining))return
       continue
     }
     active.add(index)
     try{
       const start=index*torrent.pieceSize
       const part=await readPiece(wire,index,Math.min(torrent.pieceSize,torrent.total-start))
       checkPiece(torrent,index,part)
       const left=Math.max(book.start,start)
       const right=Math.min(book.start+book.size,start+part.length)
       out.set(part.subarray(left-start,right-start),left-book.start)
       needed.delete(index)
       advertisedUntil=0
     }finally{
       active.delete(index)
       progress.dispatchEvent(new Event('progress'))
     }
   }
 }finally{
   signal.removeEventListener('abort',stop)
   stop()
 }
}

function identify(hash,left){
 return {hash,id:Buffer.concat([Buffer.from('-EP0200-'),randomBytes(12)]),left,port:tcpPort()}
}

// BEP 9 is performed only after an explicit download. The info hash is
// obtained from the release page, never from the peer supplying the metadata.
export async function receiveMetadata(socket,identity,signal,consume){
 const wire=new Wire()
 wire.use(metadata())
 const ext=wire.ut_metadata
 const closed=new AbortController()
 const deadline=timed(signal,10000)
 const stop=()=>{closed.abort();socket.destroy();wire.destroy()}
 let received=0
 socket.on('error',stop);wire.on('error',stop)
 socket.once('close',stop);wire.once('close',stop)
 const limitMetadata=b=>{if((received+=b.length)>MAX_TORRENT+131072)stop()}
 socket.on('data',limitMetadata)
 ext.on('warning',stop)
 const begin=ext.onExtendedHandshake.bind(ext)
 ext.onExtendedHandshake=message=>{
   if(!Number.isSafeInteger(message.metadata_size)||message.metadata_size>MAX_TORRENT||message.metadata_size<1)return stop()
   begin(message)
 }
 const parse=ext.onMessage.bind(ext)
 ext.onMessage=bytes=>{try{parse(bytes)}catch{stop()}}
 try{
   signal.throwIfAborted()
   const ready=once(ext,'metadata',{signal:AbortSignal.any([deadline,closed.signal])})
   wire.once('handshake',(hash,peer,options)=>{
     if(hash!==identity.hash.toString('hex')||!options.extended)return stop()
     ext.fetch()
   })
   socket.pipe(wire).pipe(socket)
   wire.handshake(identity.hash,identity.id)
   const [data]=await ready
   const torrent=torrentInfo(data)
   if(!createHash('sha1').update(torrent.rawInfo).digest().equals(identity.hash)||torrent.private)throw Error('Неподходящая раздача.')
   if(!consume)return torrent
   socket.removeListener('data',limitMetadata)
   ext.onMessage=()=>{}
   ext.onExtendedHandshake=()=>{}
   return await consume(torrent,wire)
 }finally{stop()}
}
export async function withMagnet(hash,trackers,signal,consume,{publicMagnet=false}={}){
 if(!/^[0-9a-f]{40}$/i.test(hash)||!Array.isArray(trackers)||(!trackers.length&&publicMagnet!==true))throw Error('Нет публичного трекера.')
 const identity=identify(Buffer.from(hash,'hex'),1)
 let peers=await discover({trackers,publicMagnet},identity,signal)
 // A valid public forum magnet can outlive its old announce endpoint.
 if(!peers.length&&trackers.length&&publicMagnet===true){
   signal.throwIfAborted()
   peers=await discover({trackers:[],publicMagnet},identity,signal)
 }
 if(!peers.length)throw Error('Нет доступных участников раздачи.')
 // Preserve the connection that resolved the magnet. Redialling the same
 // peer immediately can be rejected, especially on small swarms.
 const attempts=peers.slice(0,3).map(()=>new AbortController())
 let claimed=false,downloadError
 const jobs=attempts.map(async(controller,i)=>{
   const combined=AbortSignal.any([signal,controller.signal])
   const peer=peers[i]
   const socket=net.connect({host:peer.ip,port:peer.port,family:4,signal:combined})
   return receiveMetadata(socket,identity,combined,async(torrent,wire)=>{
     if(claimed)throw Error('Список файлов уже получен.')
     claimed=true
     for(const other of attempts)if(other!==controller)other.abort()
     const candidates=[{...peer,wire,socket},...peers.filter(p=>p!==peer)]
     try{return await consume({...torrent,trackers,peers:candidates})}
     catch(e){downloadError=e;throw e}
   })
 })
 try{return await Promise.any(jobs)}
 catch{throw downloadError||Error('Не удалось получить список файлов раздачи.')}
 finally{for(const job of attempts)job.abort()}
}

export async function fromPeers(torrent,book,signal,checkPiece){
 const identity=identify(createHash('sha1').update(torrent.rawInfo).digest(),torrent.total)
 const candidates=torrent.peers?.slice()||await discover(torrent,identity,signal)
 if(!candidates.length)throw Error('Никто не раздаёт эту книгу. Попробуйте позже.')
 const needed=new Set(),active=new Set(),out=Buffer.alloc(book.size)
 const first=Math.floor(book.start/torrent.pieceSize),end=Math.ceil((book.start+book.size)/torrent.pieceSize)
 for(let i=first;i<end;i++)needed.add(i)
 const done=new AbortController()
 const combined=AbortSignal.any([signal,done.signal])
 async function worker(){
   while(needed.size&&candidates.length&&!combined.aborted){
     const peer=candidates.shift()
     const socket=peer.socket||net.connect({host:peer.ip,port:peer.port,family:4,signal:combined})
     try{await receivePieces(socket,identity,torrent,book,needed,active,out,checkPiece,combined,peer.wire)}
     catch{ /* Another peer can still supply the missing or damaged piece. */ }
     if(needed.size===0)done.abort()
   }
 }
 // Dial at most six public candidates at once. Reduce concurrency for
 // large pieces so concurrent in-flight piece buffers stay within 32 MiB.
 const parallel=Math.min(candidates.length,6,Math.floor(32*1024*1024/torrent.pieceSize))
 try{await Promise.all(Array.from({length:parallel},worker))}
 finally{done.abort()}
 if(needed.size)throw Error('В раздаче не хватило частей книги. Попробуйте позже.')
 return out
}
