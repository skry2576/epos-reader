import {randomBytes} from 'node:crypto'
import dgram from 'node:dgram'
import {once} from 'node:events'
import bencode from 'bencode'
import {publicAddress,resolvePublic,timed} from './network.mjs'

// A read-only BEP 5 / BEP 43 lookup for a public forum magnet without
// an announce URL. No announce_peer, routing table, service or periodic work.
// https://www.bittorrent.org/beps/bep_0005.html
// https://www.bittorrent.org/beps/bep_0043.html
const bootstrap=['router.bittorrent.com','router.utorrent.com','dht.transmissionbt.com']
const allowed=({ip,port})=>Number.isInteger(port)&&port>=1024&&port<=65535&&publicAddress(ip)
const compact=raw=>({ip:raw.subarray(0,4).join('.'),port:raw.readUInt16BE(4)})
const rank=(id,hash)=>Buffer.from(id.map((v,i)=>v^hash[i]))

export function parsePeerReply(packet,token){
 if(!Buffer.isBuffer(packet)||packet.length>1500||!packet.length||packet[0]!==100)return
 let msg
 try{msg=bencode.decode(packet)}catch{return}
 if(!(msg?.t instanceof Uint8Array)||!token.equals(msg.t)||msg?.y?.length!==1||
    msg.y[0]!==114||!(msg.r?.id instanceof Uint8Array)||msg.r.id.length!==20)return
 const nodes=[],peers=[]
 if(Array.isArray(msg.r.values))for(const value of msg.r.values.slice(0,40)){
   if(!(value instanceof Uint8Array)||value.length!==6)continue
   const peer=compact(Buffer.from(value))
   if(allowed(peer))peers.push(peer)
 }
 if(msg.r.nodes instanceof Uint8Array&&msg.r.nodes.length%26===0){
   const bytes=Buffer.from(msg.r.nodes)
   for(let i=0;i<Math.min(bytes.length,26*16);i+=26){
     const node=compact(bytes.subarray(i+20))
     if(allowed(node))nodes.push({...node,id:bytes.subarray(i,i+20)})
   }
 }
 return {peers,nodes}
}

async function exchange(dest,request,signal){
 if(!allowed(dest))return
 signal.throwIfAborted()
 const socket=dgram.createSocket('udp4')
 socket.on('error',()=>{})
 try{
   const ready=once(socket,'connect',{signal})
   socket.connect(dest.port,dest.ip)
   await ready
   // A connected socket only receives replies from its selected endpoint.
   const reply=once(socket,'message',{signal})
   socket.send(request)
   return (await reply)[0]
 }finally{socket.close()}
}

export async function publicMagnetPeers(hash,signal,{resolve=resolvePublic,send=exchange}={}){
 if(!Buffer.isBuffer(hash)||hash.length!==20)throw Error('Неверный идентификатор раздачи.')
 signal.throwIfAborted()
 const id=randomBytes(20)
 const queued=new Map(),used=new Set(),peers=new Map()
 const stop=new AbortController()
 const scope=timed(AbortSignal.any([stop.signal,signal]),5400)
 const add=node=>{
   if(!allowed(node))return
   const key=node.ip+':'+node.port
   if(used.has(node.ip)||queued.has(key)||queued.size>=112)return
   queued.set(key,{...node,key,rank:node.id?rank(node.id,hash):Buffer.alloc(20)})
 }
 const work=async()=>{
   const servers=await Promise.allSettled(bootstrap.map(name=>resolve(name,scope)))
   if(scope.aborted)return
   for(const s of servers)if(s.value)add({ip:s.value,port:6881})
   let count=0
   async function worker(){
     while(!scope.aborted&&count<36&&peers.size<12&&queued.size){
       let dest
       for(const v of queued.values())if(!dest||dest.rank.compare(v.rank)<0)dest=v
       queued.delete(dest.key)
       if(used.has(dest.ip))continue
       used.add(dest.ip)
       count++
       const token=randomBytes(6)
       const bytes=bencode.encode({t:token,y:'q',ro:1,q:'get_peers',a:{id,info_hash:hash,want:['n4']}})
       try{
         const raw=await send(dest,bytes,timed(scope,950))
         const found=parsePeerReply(raw,token)
         if(!found)continue
         for(const peer of found.peers)peers.set(peer.ip+':'+peer.port,peer)
         for(const node of found.nodes)add(node)
       }catch{/* Another public node may respond. */}
     }
   }
   await Promise.all([worker(),worker(),worker()])
 }
 try{
   await Promise.race([work(),new Promise(resolve=>scope.addEventListener('abort',resolve,{once:true}))])
   signal.throwIfAborted()
   return [...peers.values()].slice(0,12)
 }finally{stop.abort()}
}
