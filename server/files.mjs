import {sendBytes,localRequest} from './torrent-file.mjs'
import {timed} from './network.mjs'
import {MAX_BOOK} from '../web/lib/formats.js'

// Resolve an opaque library key, never a URL supplied by the client. Only
// registered adapters can perform a download, on an explicit button tap.
export function createFiles(sources){
 const adapters=new Map(sources.filter(p=>p.download).map(p=>[p.id,p.download]))
 let jobs=0
 return async function serveFile(req,res,path,json){
   const route=/^\/api\/files\/([a-z0-9]+)\/([a-z\d][\w.-]{0,215}(?:\/[A-Za-z0-9_-]{1,120})?)$/i.exec(path)
   if(!route||!adapters.has(route[1]))return json({error:'Источник не найден.'},404)
   if(jobs>=4)return json({error:'Дождитесь завершения загрузок.'},429)
   const controller=new AbortController()
   res.once('close',()=>controller.abort())
   jobs++
   try{
     const allowPeers=req.method==='POST'&&localRequest(req)
     const {bytes,transport='https'}=await adapters.get(route[1])(route[2],timed(controller.signal,68000),allowPeers)
     if(!bytes?.length||bytes.length>MAX_BOOK)throw Error('Файл книги слишком большой или пуст.')
     if(!res.destroyed)sendBytes(res,bytes,transport)
   }catch(e){
     if(!res.destroyed)json({error:/^[А-ЯЁ]/.test(e.message)?e.message:'Библиотека временно не отдаёт файл. Попробуйте ещё раз.'},e.code==='EXPIRED_EDITION'?410:502)
   }finally{jobs--}
 }
}
