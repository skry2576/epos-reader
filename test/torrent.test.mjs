import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import net from 'node:net'
import bencode from 'bencode'
import Wire from 'bittorrent-protocol'
import metadata from 'ut_metadata'
import {torrentInfo} from '../web/lib/torrent.js'
import {bookEntries} from '../web/lib/formats.js'
import {httpAnnounce,receivePieces,receiveMetadata,discover} from '../server/peers.mjs'
import {publicAddress,webBytes} from '../server/network.mjs'
import {sha1,checkPiece,fileURL,fromWebSeed,getTorrentBook} from '../server/torrent-file.mjs'

function fixture(parts,size=8){
 const data=Buffer.concat(parts.map(([,bytes])=>Buffer.from(bytes)))
 const pieces=[]
 for(let pos=0;pos<data.length;pos+=size)pieces.push(sha1(data.subarray(pos,pos+size)))
 const info={name:'Книги',files:parts.map(([name,bytes])=>({path:name.split('/'),length:Buffer.byteLength(bytes)})),
   'piece length':size,pieces:Buffer.concat(pieces)}
 const bytes=bencode.encode({info,'url-list':'https://example.org/public/'})
 return {bytes,data,torrent:torrentInfo(bytes),info}
}
test('torrent picks only supported books and preserves the original info dictionary',()=>{
 const {torrent,info}=fixture([['Иванов/Мир Мечты.fb2.zip','текст'],['sample.epub','sample'],['readme.txt','about'],['cover.jpg','img'],['Проза.epub','epub']])
 assert.deepEqual([...torrent.rawInfo],[...bencode.encode(info)])
 assert.deepEqual(torrent.books.map(b=>b.index),[4,0,1])
 assert.equal(bookEntries(torrent.books,'Мир Мечты')[0].index,0)
 assert.equal(decodeURIComponent(fileURL(torrent,torrent.files[0],torrent.seeds[0]).pathname),'/public/Книги/Иванов/Мир Мечты.fb2.zip')
})
test('path traversal, invalid size, extra data, malformed piece tables and v2-only are rejected',()=>{
 const {bytes,info}=fixture([['Книга.txt','text']])
 for(const data of [bytes.subarray(0,-1),Buffer.concat([bytes,Buffer.from('junk')]),Buffer.from('di9ee'),
   bencode.encode({info:{...info,pieces:'abc'}}),bencode.encode({info:{...info,files:[{path:['..','x'],length:4}]}}),
   bencode.encode({info:{...info,'piece length':0}}),bencode.encode({info:{'meta version':2}})])
   assert.throws(()=>torrentInfo(data))
})
test('web seed reads only the chosen file and required boundary bytes, verifying every piece',async()=>{
 const parts=[['1.dat','...........'],['2.txt','TARGET FILE'],['3.dat','1234567890'],['4.epub','NONE']]
 const {torrent}=fixture(parts)
 const seen=[]
 const fetchBytes=async(url,options)=>{
   const name=decodeURIComponent(url.pathname.split('/').at(-1))
   seen.push([name,options.range])
   const data=Buffer.from(parts.find(p=>p[0]===name)[1])
   return options.range?data.subarray(options.range[0],options.range[1]+1):data
 }
 const load=options=>fromWebSeed(torrent,torrent.books.find(b=>b.index===1),torrent.seeds[0],{fetchBytes,...options})
 assert.equal(String(await load()),'TARGET FILE')
 assert.deepEqual(seen,[['1.dat',[8,10]],['2.txt',undefined],['3.dat',[0,1]]])
 seen.length=0
 assert.equal(String(await load({hash:sha1('TARGET FILE').toString('hex')})),'TARGET FILE')
 assert.deepEqual(seen,[['2.txt',undefined]])
 parts[1][1]='OTHER BYTES'
 await assert.rejects(load(),/сумм/)
 await assert.rejects(load({hash:sha1('TARGET FILE').toString('hex')}),/сумм/)
})
test('tracker addresses, private peers and loopback web seeds cannot address local services',async()=>{
 for(const host of ['127.0.0.1','192.168.0.1','169.254.169.254','10.0.0.1','0.0.0.0','224.0.0.1','::1','localhost','100.64.0.1','168.63.129.16'])assert.equal(publicAddress(host),false)
 for (const url of ['http://127.0.0.1/','https://user@example.org/','file:///c:/x.txt','http://example.org:5432'])
   await assert.rejects(webBytes(url,{signal:AbortSignal.timeout(2000),limit:5}))
 const peers=await httpAnnounce('https://tracker.example/announce',{hash:randomBytes(20),id:randomBytes(20),left:123,port:54321},null,async(url,options)=>{
   assert.ok(url.search.includes('info_hash=')&&url.search.includes('compact=1'))
   assert.equal(options.redirects,0)
   return bencode.encode({peers:Buffer.from([127,0,0,1,10,10,8,8,8,8,26,225,8,8,8,8,0,22])})
 })
 assert.deepEqual(peers,[{ip:'8.8.8.8',port:6881}])
 const {torrent}=fixture([['2.txt','test']])
 await assert.rejects(getTorrentBook({...torrent,private:true,seeds:[],trackers:['http://localhost']},0,{allowPeers:true,signal:AbortSignal.timeout(1000)}),/Закрытая/)
})
test('two local BitTorrent peers transfer and verify only the pieces of the selected book',{timeout:8500},async t=>{
 const size=32768
 const {torrent,data}=fixture([['intro.dat',randomBytes(size+6)],['book.txt',randomBytes(56604)],['another.epub',randomBytes(size*2)]],size)
 const book=torrent.files[1],needed=new Set([1,2]),out=Buffer.alloc(book.size),seen=[]
 const remote=net.createServer(socket=>{
   const wire=new Wire()
   socket.on('error',()=>wire.destroy())
   wire.on('error',()=>socket.destroy())
   wire.on('handshake',hash=>{wire.handshake(hash,randomBytes(20));wire.bitfield(Buffer.of(0xff));wire.unchoke()})
   wire.on('request',(i,offset,length,reply)=>{
     seen.push(i);reply(null,data.subarray(i*size+offset,i*size+offset+length))
   })
   socket.pipe(wire).pipe(socket)
 })
 remote.listen(0,'127.0.0.1')
 await once(remote,'listening')
 const socket=net.connect(remote.address().port,'127.0.0.1')
 t.after(()=>{socket.destroy();remote.close()})
 await receivePieces(socket,{hash:sha1(torrent.rawInfo),id:randomBytes(20)},torrent,book,needed,new Set(),out,checkPiece,AbortSignal.timeout(6500))
 assert.equal(needed.size,0)
 assert.deepEqual(out,data.subarray(book.start,book.start+book.size))
 assert.deepEqual([...new Set(seen)],[1,2])
})

test('magnet resolves the original file list over a local BitTorrent metadata exchange', {timeout:7200},async t=>{
 const {torrent,bytes}=fixture([['Пьеса.fb2','Книга']],16)
 const id={hash:sha1(torrent.rawInfo),id:randomBytes(20)}
 const remote=net.createServer(socket=>{
   const wire=new Wire()
   socket.on('error',()=>wire.destroy());wire.on('error',()=>socket.destroy())
   wire.use(metadata(bytes))
   wire.on('handshake',hash=>wire.handshake(hash,randomBytes(20)))
   socket.pipe(wire).pipe(socket)
 })
 remote.listen(0,'127.0.0.1')
 await once(remote,'listening')
 const socket=net.connect(remote.address().port,'127.0.0.1')
 t.after(()=>{socket.destroy();remote.close()})
 const received=await receiveMetadata(socket,id,AbortSignal.timeout(5100))
 assert.equal(received.books[0].name,'Пьеса.fb2')
 assert.equal(sha1(received.rawInfo).toString('hex'),id.hash.toString('hex'))
})

test('a late have message is accepted after the peer unchokes', {timeout:5600},async t=>{
 const {torrent,data}=fixture([['Рассказ.fb2','текст рассказа']],64)
 const remote=net.createServer(socket=>{
   const wire=new Wire()
   socket.on('error',()=>wire.destroy());wire.on('error',()=>socket.destroy())
   wire.on('handshake',hash=>{
     wire.handshake(hash,randomBytes(20))
     wire.unchoke()
     setTimeout(()=>wire.have(0),80)
   })
   wire.on('request',(i,offset,length,reply)=>reply(null,data.subarray(offset,offset+length)))
   socket.pipe(wire).pipe(socket)
 })
 remote.listen(0,'127.0.0.1')
 await once(remote,'listening')
 const socket=net.connect(remote.address().port,'127.0.0.1')
 t.after(()=>{socket.destroy();remote.close()})
 const out=Buffer.alloc(data.length)
 await receivePieces(socket,{hash:sha1(torrent.rawInfo),id:randomBytes(20)},torrent,torrent.files[0],
   new Set([0]),new Set(),out,checkPiece,AbortSignal.timeout(3500))
 assert.deepEqual(out,data)
})

test('the peer providing magnet metadata also supplies the book on the same TCP connection',{timeout:6000},async t=>{
 const {torrent,bytes,data}=fixture([['Рассказ.txt','Небо темнело...']],16)
 const identity={hash:sha1(torrent.rawInfo),id:randomBytes(20)}
 let connections=0
 const server=net.createServer(socket=>{
   connections++
   const wire=new Wire()
   socket.on('error',()=>wire.destroy());wire.on('error',()=>socket.destroy())
   wire.use(metadata(bytes))
   wire.on('handshake',hash=>{
     wire.handshake(hash,randomBytes(20))
     wire.bitfield(Buffer.of(0xff))
   })
   wire.on('interested',()=>wire.unchoke())
   wire.on('request',(i,off,n,reply)=>reply(null,data.subarray(i*16+off,i*16+off+n)))
   socket.pipe(wire).pipe(socket)
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const socket=net.connect(server.address().port,'127.0.0.1')
 t.after(()=>{socket.destroy();server.close()})
 const signal=AbortSignal.timeout(4400)
 const result=await receiveMetadata(socket,identity,signal,(manifest,wire)=>getTorrentBook({
    ...manifest,trackers:[],peers:[{socket,wire}]
 },0,{signal,allowPeers:true}))
 assert.equal(result.transport,'peer')
 assert.deepEqual(result.bytes,data)
 assert.equal(connections,1)
})

test('tracker discovery starts the first full wave without waiting for a non-responsive tracker',async()=>{
 const trackers=['https://first.example.org/announce','udp://slow.example.org:1337']
 let stopped=false
 const peers=Array.from({length:6},(_,i)=>({ip:'8.8.8.'+(i+1),port:6881}))
 const result=await discover({trackers},{},AbortSignal.timeout(1300),async(url,identity,signal)=>{
   if(url===trackers[0])return [...peers,...peers]
   return new Promise((_,reject)=>signal.addEventListener('abort',()=>{stopped=true;reject(signal.reason)}))
 })
 assert.deepEqual(result,peers)
 assert.ok(stopped)
})
