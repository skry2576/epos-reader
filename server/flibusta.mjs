import {opdsCatalog,parseFeed} from './opds.mjs'
import {timed} from './network.mjs'
import {fitsScope} from './collection.mjs'
import {MAX_BOOK} from '../web/lib/formats.js'
import {archive} from '../web/lib/zip.js'
import {searchKey} from '../web/lib/search-text.js'
import {volumeIndex} from '../web/lib/series.js'

const site='https://flibusta.is'
const mirror='https://flibusta.site'
const converted=new Map([
 ['fb2/opds',['application/fb2+zip','fb2.zip']],
 ['epub/opds',['application/epub+zip','epub']],
 ['mobi/opds',['application/x-mobipocket-ebook','mobi']]
])
const originals=new Map([
 ['pdf',['application/pdf','pdf']],['epub',['application/epub','epub']],
 ['djvu',['application/djvu','djvu']],['djvu+zip',['application/djvu+zip','djvu.zip']],
 ['fb2+zip',['application/fb2+zip','fb2.zip']],['mobi',['application/x-mobipocket-ebook','mobi']]
])
function format(path,mime,declared){
 const info=path==='download'?originals.get(declared):converted.get(path)
 if(info&&info[0]===mime)return info[1]
}

// The catalogue announces a relative acquisition URL. A file request may then
// redirect to its static host. Bind the destination to that edition and format.
function allowedFile(url,entry,id){
 if(url.username||url.password||url.search||url.hash)return false
 if(url.href===entry.link)return true
 if(!['https://static.flibusta.is','https://static.flibusta.site'].includes(url.origin))return false
 const dir=entry.link.endsWith('/download')?'usr':'fb2'
 const path=url.pathname
 return path.startsWith('/b.'+dir+'/')&&path.endsWith('.'+id+'.'+entry.format)&&
   /^\/b\.(?:fb2|usr)\/[^/]+$/.test(path)&&!/%(?:2f|5c|00)/i.test(path)
}
function validFile(bytes,format){
 if(format==='pdf')return bytes.subarray(0,5).toString()==='%PDF-'
 if(format==='djvu')return bytes.subarray(0,8).toString()==='AT&TFORM'
 if(format==='mobi')return bytes.subarray(60,68).toString()==='BOOKMOBI'
 if(bytes.length<4||bytes.readUInt32LE(0)!==0x04034b50)return false
 const zip=archive(bytes)
 if(format==='epub')return zip.has('META-INF/container.xml')
 const ext=format==='fb2.zip'?/\.fb2$/i:/\.djvu?$/i
 return zip.files.some(f=>ext.test(f.name)&&!f.locked&&f.size>0&&f.size<=MAX_BOOK)
}
function relations(links){
 const series=[]
 for(const item of links){
   if(item.getAttribute('rel')!=='related'||item.getAttribute('type')!=='application/atom+xml')continue
   const path=item.getAttribute('href')
   const title=item.getAttribute('title')?.match(/^Все книги серии ["«](.{1,200})["»]$/u)?.[1]
   if(title&&/^\/opds\/sequencebooks\/[1-9]\d{0,11}$/.test(path))series.push({path,title})
 }
 return series
}

async function read(config,get,path,signal,lang){
 // One logical source. Only retry a transport failure, never a restriction,
 // a rate limit, a valid empty feed or a cancelled search.
 let data
 try{
   data=await get(new URL(path,site),2e6,{signal:timed(signal,5500),headers:{Accept:'application/atom+xml'}})
 }catch(error){
   signal?.throwIfAborted()
   if(![502,503,504].includes(error.status)&&error.name!=='TimeoutError'&&!(error instanceof TypeError))throw error
   data=await get(new URL(path,mirror),2e6,{signal:timed(signal,8500),headers:{Accept:'application/atom+xml'}})
 }
 return parseFeed(data.toString(),config,lang)
}

function byTitle(query,rows){
 const key=searchKey(query),words=key.split(' ')
 const score=book=>Number(searchKey(book.title)===key)*4+
   Number(book.title.toLowerCase()===query.toLowerCase())*2-
   Number(/автор неизвестен|неизвестный автор|^unknown\b/i.test(book.author))
 return rows.filter(({book})=>{
   const title=searchKey(book.title)
   // Short titles must be whole words. «Яд» also occurs inside «отряд».
   if(key.length<=2)return title.split(' ').includes(key)
   return words.every(w=>title.includes(w))
 }).sort(({book:a},{book:b})=>score(b)-score(a)||a.title.length-b.title.length)
}

function matchVolume(series,book){
 const title=book.title.replace(/\s*\[(?:litres|литрес|рассказ|fb2|epub)\]\s*$/iu,'')
 for(const author of [book.author,...book.author.split(', ')]){
   const i=volumeIndex(series,{title,author})
   if(i>=0)return series.volumes[i]
 }
}

async function searchFeed(config,get,q,signal,lang,context){
 const books=async (title,stop=signal)=>{
   const path='/opds/search?searchType=books&searchTerm='+encodeURIComponent(title)
   return byTitle(title,await read(config,get,path,stop,lang))
 }
 const {series,focus,volume}=context||{}
 if(!series)return books(q)

 // A series name need not appear in the titles. Follow the OPDS relation of
 // a known volume only when the series name matches one of its aliases.
 const candidates=focus?series.volumes.filter(v=>fitsScope(v,context,'')):series.volumes
 const seed=volume||candidates.reduce((top,v)=>!top||(v.votes||0)>(top.votes||0)?v:top,null)
 if(!seed)return books(q)
 const first=await books(seed.title)
 const names=new Set([series.title,...(series.aliases||[])].map(searchKey))
 const relation=first.flatMap(row=>row.relations).find(r=>names.has(searchKey(r.title)))
 const inSeries=row=>relation&&row.relations.some(r=>r.path===relation.path&&names.has(searchKey(r.title)))
 const selected=first.filter(row=>inSeries(row)||matchVolume(series,row.book))
 let extra=[]
 // Leave enough time to return the matching seed if the cycle is slow.
 const stop=timed(signal,7500)
 try{
   if(!volume&&relation)extra=(await read(config,get,relation.path,stop,lang)).filter(inSeries)
   else if(!volume&&searchKey(seed.title)!==searchKey(q))extra=(await books(q,stop)).filter(row=>matchVolume(series,row.book))
 }catch(error){
   signal?.throwIfAborted()
   if(!selected.length)throw error
 }
 const found=new Map()
 for(const row of [...extra,...selected]){
   const work=matchVolume(series,row.book)
   if((volume||focus)&&!fitsScope(work?{...work,workId:work.id}:row.book,context,''))continue
   row.book.seriesId=series.id
   row.book.seriesTitle=series.title
   if(work){
     row.book.workId=work.id
     row.book.popularity=work.votes
   }
   found.set(row.key,row)
 }
 return [...found.values()].slice(0,40)
}

export const flibustaConfig={
 id:'flibusta',label:'Флибуста',site,timeout:23000,scoped:true,minQuery:2,
 languages:['ru','all','uk','en','fr','de','pl'],
 // Different editions can share an opaque Atom tag. The /b/ URL identifies
 // the actual edition, and must match the open-access link in the same entry.
 bookTag:/^tag:book:[a-f0-9]{32}$/,format,relations,allowedFile,validFile,searchFeed
}
export const flibusta=opdsCatalog(flibustaConfig)
