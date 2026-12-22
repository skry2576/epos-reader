import {readFile,writeFile,rename,mkdir,stat} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const directory=fileURLToPath(new URL('../var/catalogs/',import.meta.url))
export const norm=value=>String(value||'').normalize('NFKC').toLowerCase().replaceAll('ё','е')
 .replace(/[^\p{L}\p{N}]+/gu,' ').trim()
export const DAY=24*60*60*1000

// Keep public catalogue rows only. Text downloads have no persistence on the server.
// A single refresh serves all searches and a stale index can survive a network outage.
export function catalog(name,build,{ttl=DAY,prepare=rows=>rows}={}){
 if(!/^[a-z0-9-]+$/.test(name))throw Error('Invalid catalog identifier')
 const path=join(directory,name+'.json')
 let data,until=0,inflight,first=true,lastError
 async function refresh(){
   if(first){
     first=false
     try{
       const {mtimeMs}=await stat(path)
       const stored=JSON.parse(await readFile(path,'utf8'))
       if(Array.isArray(stored)&&stored.length){
         data=prepare(stored)
         if(mtimeMs+ttl>Date.now()){
           until=mtimeMs+ttl
           return data
         }
       }
     }catch{/* An absent or incomplete local cache will be rebuilt. */}
   }
   try{
     const rows=await build()
     if(!Array.isArray(rows)||!rows.length)throw Error('Пустой каталог.')
     const ready=prepare(rows)
     await mkdir(directory,{recursive:true})
     const temp=path+'.'+process.pid+'.tmp'
     await writeFile(temp,JSON.stringify(rows))
     await rename(temp,path)
     data=ready;until=Date.now()+ttl
   }catch(error){
     until=Date.now()+60000
     lastError=error
     if(!data)throw error
   }
   return data
 }
 return async()=>{
   if(Date.now()>=until&&!inflight){
     inflight=refresh().finally(()=>{inflight=null})
     if(data)inflight.catch(()=>{})
   }
   if(data)return data
   if(inflight)return inflight
   throw lastError
 }
}
export function searchable(rows){
 return rows.map(b=>({...b,text:norm(b.title+' '+b.author),titleKey:norm(b.title)}))
}
export function findRows(rows,query,lang,limit=12){
 const key=norm(query)
 if(!key)return []
 const terms=key.split(' ')
 const found=[]
 for(const row of rows){
   if(lang!=='all'&&row.language!==lang||!terms.every(t=>row.text.includes(t)))continue
   const quality=row.titleKey===key?4:row.titleKey.startsWith(key)?3:row.titleKey.includes(key)?2:1
   found.push([quality,row])
 }
 return found.sort(([a,x],[b,y])=>b-a||x.title.length-y.title.length).slice(0,limit).map(([,row])=>row)
}
export async function available(records,fn){
 const list=await Promise.allSettled(records.map(fn))
 const hits=list.flatMap(r=>r.value?[r.value]:[])
 if(!hits.length&&list.length&&list.every(r=>r.status==='rejected'))throw list[0].reason
 return hits
}
