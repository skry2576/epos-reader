import {createServer} from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve,extname,join} from 'node:path'
import {readFile, mkdir} from 'node:fs/promises'
import {localTorrent} from './torrent-file.mjs'
import {vendor} from './vendor.mjs'
import {createState} from './state.mjs'
import {createSearch,providers} from './search.mjs'
import {createFiles} from './files.mjs'
const root=fileURLToPath(new URL('../web/',import.meta.url))
const defaultDir=fileURLToPath(new URL('../var/',import.meta.url))
const types={'.css':'text/css','.js':'text/javascript','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2','.txt':'text/plain','.webmanifest':'application/manifest+json'}
export async function createApp({dbPath,search=createSearch(),accessToken}={}){
 if (!dbPath){await mkdir(defaultDir,{recursive:true});dbPath=join(defaultDir,'reader.sqlite')}
 const state=createState(dbPath,{localProfile:Boolean(accessToken)})
 const buckets=new Map()
 const serveFile=createFiles(providers)
 const server=createServer(async(req,res)=>{
   const json=(value,code=200)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
   try{
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.wikisource.org https://raw.githubusercontent.com https://archive.org https://*.archive.org https://dataverse.pushdom.ru https://dracor.org; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'self'")
    if(accessToken && (req.headers.host!=='127.0.0.1:'+req.socket.localPort ||
       !req.headers.cookie?.split(/;\s*/).includes('epos_mobile='+accessToken))){
      req.resume()
      return json({error:'Откройте приложение Эпос.'},403)
    }
    const url=new URL(req.url,'http://localhost')
    const path=url.pathname
    const isRead=['GET','HEAD'].includes(req.method)
    if(path.startsWith('/api/')){
      if(req.headers['sec-fetch-site']==='cross-site'||(!isRead && req.headers.origin && new URL(req.headers.origin).host!==req.headers.host))return json({error:'Чужой источник запроса'},403)
      if(isRead && path==='/api/sources')return json(search.sources)
      if(isRead && path==='/api/health')return json({ok:true})
      if(isRead && (path==='/api/search'||path==='/api/series')){
        const q=(url.searchParams.get('q')||'').trim().replace(/\s+/g,' ').replace(/\s*\.(book|epub|fb2|mobi|pdf|txt)$/i,'').trim()
        const language=url.searchParams.get('lang')||'ru'
        if(!['ru','en','de','fr','uk','pl','all'].includes(language))return json({error:'Язык не поддерживается'},400)
        if(q.length<2||q.length>100)return json({error:'Введите от 2 до 100 символов'},400)
        const now=Date.now(),client=req.socket.remoteAddress+'|'+path
        for(const [k,b] of buckets)if(b.expires<=now)buckets.delete(k)
        if(!buckets.has(client))buckets.set(client,{expires:now+60000,used:0})
        if(++buckets.get(client).used>50)return json({error:'Слишком много запросов. Повторите через минуту.'},429)
        const watch=new AbortController()
        res.once('close',()=>watch.abort())
        if(path==='/api/series'){
          const author=(url.searchParams.get('author')||'').trim()
          if(author.length>320)return json({error:'Слишком длинное имя автора'},400)
          const signal=AbortSignal.any([watch.signal,AbortSignal.timeout(10000)])
          try{
            const found=await search.series?.(q,language,signal,author)
            if(!res.destroyed)return json({series:found||null})
          }catch{
            if(!res.destroyed)return json({series:null,unavailable:true})
          }
          return
        }
        const options={literal:url.searchParams.get('literal')==='1'}
        if(url.searchParams.get('stream')==='1'){
          res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','X-Accel-Buffering':'no'})
          res.flushHeaders()
          await search.run(q,p=>{if(!res.destroyed)res.write(JSON.stringify(p)+'\n')},language,watch.signal,options)
          return res.end()
        }
        return json({query:q,sources:await search.run(q,undefined,language,watch.signal,options)})
      }
      if(['GET','POST'].includes(req.method)&&path.startsWith('/api/files/'))return await serveFile(req,res,path,json)
      if(path==='/api/torrent'&&req.method==='POST')return await localTorrent(req,res,url,json)
      if(await state.handle(req,res,path))return
      return json({error:'Адрес не найден'},404)
    }
    if(!isRead)return json({error:'Недоступный метод'},405)
    if(path.startsWith('/vendor/')){
      const data=await vendor(path)
      if(!data)return json({error:'Модуль не найден'},404)
      res.writeHead(200,{'Content-Type':'text/javascript','Content-Length':data.length,'Cache-Control':'public, max-age=3600'})
      return res.end(data)
    }
    const rel=path==='/'?'index.html':path.slice(1)
    const mime=types[extname(rel)]
    if(!mime||!/^[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/.test(rel))return json({error:'Файл не найден'},404)
    const data=await readFile(resolve(root,rel))
    res.writeHead(200,{'Content-Type':mime,'Content-Length':data.length,'Cache-Control':rel.startsWith('assets/')?'public, max-age=3600':'no-cache'})
    res.end(data)
   }catch(e){
    if(res.headersSent)return res.end()
    if(e.code==='ENOENT')return json({error:'Файл не найден'},404)
    console.error(e.message)
    json({error:'Ошибка сервера'},500)
   }
 })
 server.on('close',()=>state.close())
 return server
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const server=await createApp()
 const host=process.env.HOST||'127.0.0.1'
 const port=Number(process.env.PORT||4173)
 server.listen(port,host,()=>console.log('Эпос • http://'+host+':'+server.address().port))
 for(const p of providers)if(p.warm)p.warm().catch(()=>console.warn('Каталог пока недоступен',p.label))
 for (const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>server.close())
}
