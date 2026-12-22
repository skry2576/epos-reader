import {MAX_TORRENT,bookEntries} from './formats.js'

const bad=()=>{throw Error('Повреждён или не поддерживается файл .torrent.')}
const utf8=new TextDecoder()
const string=b=>b instanceof Uint8Array?utf8.decode(b):''
const safeSegment=s=>s&&s.length<=600&&!/[\u0000-\u001f\u007f/\\]/.test(s)&&s!=='.'&&s!=='..'
const list=v=>Array.isArray(v)?v:[v]

// A bounded bencode reader. Keep the exact encoded info dictionary for the v1
// info hash. File paths are displayed only, never used as local filesystem paths.
export function torrentInfo(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length>MAX_TORRENT||bytes[0]!==100)bad()
 let pos=0,count=0,rawInfo
 function number(until,negative){
   const start=pos
   while(pos<bytes.length&&bytes[pos]!==until&&pos-start<18)pos++
   if(bytes[pos++]!==until)bad()
   const raw=string(bytes.subarray(start,pos-1))
   const value=Number(raw)
   if(!Number.isSafeInteger(value)||raw!==String(value)||(!negative&&value<0))bad()
   return value
 }
 function blob(){
   const n=number(58,false)
   const start=pos
   if((pos+=n)>bytes.length)bad()
   return bytes.subarray(start,pos)
 }
 function read(depth){
   if(++count>130000||depth>24||pos>=bytes.length)bad()
   const tag=bytes[pos]
   if(tag>=48&&tag<=57)return blob()
   pos++
   if(tag===105)return number(101,true)
   if(tag===108){
     const values=[]
     while(bytes[pos]!==101)values.push(read(depth+1))
     pos++
     return values
   }
   if(tag!==100)bad()
   const item=Object.create(null)
   while(bytes[pos]!==101){
     const raw=blob()
     if(raw.length>1024)bad()
     const key=string(raw)
     if(Object.hasOwn(item,key))bad()
     const start=pos
     item[key]=read(depth+1)
     if(depth===0&&key==='info')rawInfo=bytes.subarray(start,pos)
   }
   pos++
   return item
 }
 const torrent=read(0),info=torrent.info
 if(!info||!rawInfo||pos!==bytes.length)bad()
 if(info['meta version']===2&&!info.pieces)throw Error('Нужна раздача BitTorrent v1 или гибридная v1/v2.')
 const root=string(info['name.utf-8']||info.name)
 if(!safeSegment(root))bad()
 const multi=Array.isArray(info.files)
 const records=multi?info.files:[info]
 if(!records.length||records.length>18000)bad()
 const names=new Set()
 let total=0
 const files=records.map((f,index)=>{
   if(!f||!Number.isSafeInteger(f.length)||f.length<0||f['symlink path'])bad()
   const parts=multi?f['path.utf-8']||f.path:[info['name.utf-8']||info.name]
   if(!Array.isArray(parts)||!parts.length||parts.length>32)bad()
   const path=parts.map(string)
   if(!path.every(safeSegment))bad()
   const name=path.join('/')
   if(name.length>2200||names.has(name))bad()
   names.add(name)
   const file={name,index,start:total,size:f.length,padding:string(f.attr).includes('p')}
   total+=f.length
   if(!Number.isSafeInteger(total))bad()
   return file
 })
 const pieceSize=info['piece length'],pieces=info.pieces
 if(!total||!(pieces instanceof Uint8Array)||!Number.isSafeInteger(pieceSize)||pieceSize<1||pieceSize>16*1024*1024||
    pieces.byteLength!==Math.ceil(total/pieceSize)*20)bad()
 const publicUrls=(items,schemes)=>[...new Set(items.map(string).filter(s=>s.length<=2048&&schemes.test(s)))].slice(0,10)
 const seeds=publicUrls(list(torrent['url-list']),/^https?:\/\//i)
 const trackers=publicUrls([torrent.announce,...list(torrent['announce-list']).flat()],/^(?:https?|udp):\/\//i)
 const books=bookEntries(files.filter(f=>!f.padding))
 return {root,files,rawInfo,multi,pieces,pieceSize,total,seeds,trackers,books,private:info.private===1}
}
