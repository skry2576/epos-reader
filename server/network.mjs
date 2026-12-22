import http from 'node:http'
import https from 'node:https'
import {lookup} from 'node:dns/promises'
import {isIPv4} from 'node:net'
import ipaddr from 'ipaddr.js'

export const clientName = 'EposReader/0.2' + (process.env.BOOK_SEARCH_CONTACT ? ' ('+process.env.BOOK_SEARCH_CONTACT+')':'')
export const timed=(signal,ms)=>signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms)

export async function limitedBody(stream,limit){
 const chunks=[]
 let size=0
 for await (const chunk of stream){
   if((size+=chunk.length)>limit)throw Error('Файл больше допустимого размера.')
   chunks.push(chunk)
 }
 return Buffer.concat(chunks,size)
}

export function publicAddress(address){
 return isIPv4(address)&&ipaddr.parse(address).range()==='unicast'&&address!=='168.63.129.16'
}
export async function resolvePublic(hostname,signal){
 signal?.throwIfAborted()
 const {address}=await lookup(hostname,{family:4})
 if(!publicAddress(address))throw Error('Локальные адреса недопустимы.')
 signal?.throwIfAborted()
 return address
}

// Do not let addresses from user-supplied torrent metadata reach local services.
// Resolve once per request, pin the validated IP and re-check every redirect.
export async function webBytes(input,{signal,limit,range,tracker=false,hosts,redirects=4}){
 const url=new URL(input)
 const port=Number(url.port||(url.protocol==='https:'?443:80))
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.hash||
   (hosts&&!hosts(url))||!(tracker?[80,443,8080,6969,1337]:[80,443]).includes(port))
   throw Error('Недопустимый адрес загрузки.')
 const address=await resolvePublic(url.hostname,signal)
 const get=url.protocol==='https:'?https.get:http.get
 const response=await new Promise((resolve,reject)=>{
   const headers={'User-Agent':clientName,'Accept-Encoding':'identity'}
   if(range)headers.Range='bytes='+range[0]+'-'+range[1]
   get(url,{signal,headers,agent:false,family:4,lookup:(_,opts,cb)=>cb(null,address,4)},resolve).on('error',reject)
 })
 const status=response.statusCode
 if([301,302,303,307,308].includes(status)&&response.headers.location&&redirects>0){
   response.destroy()
   return webBytes(new URL(response.headers.location,url),{signal,limit,range,tracker,hosts,redirects:redirects-1})
 }
 if((status!==200&&status!==206)||Number(response.headers['content-length'])>limit||
   (status===206&&(!range||!response.headers['content-range']?.startsWith('bytes '+range.join('-')+'/')))){
   response.destroy()
   throw Error('Источник не вернул нужный файл.')
 }
 return limitedBody(response,limit)
}

export async function boundedFetch(url,limit,options={}){
 const response=await fetch(url,{...options,redirect:'error',headers:{'User-Agent':clientName,...options.headers}})
 if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit){
   await response.body?.cancel()
   throw Object.assign(Error('Источник не вернул нужный файл.'),{status:response.status})
 }
 return limitedBody(response.body,limit)
}
