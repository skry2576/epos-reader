import {DOMParser} from '@xmldom/xmldom'
import {boundedFetch,webBytes,timed} from './network.mjs'
import {MAX_BOOK} from '../web/lib/formats.js'
import {norm} from './index-cache.mjs'

// Read acquisition links only from a registered provider's public OPDS feed.
// In particular, do not construct download URLs from IDs in bibliographic cards.
const children=(node,name)=>Array.from(node?.childNodes||[]).filter(n=>n.nodeType===1&&n.localName===name)
function authorName(name){
 const parts=name.split(' ')
 // This OPDS catalogue lists family name first. Restore the usual display order
 // for Russian personal names, leaving handles and organizations untouched.
 if(parts.length<2||parts.length>3||!parts.every(p=>/^[А-ЯЁІЇЄҐ][а-яёіїєґ-]+$/u.test(p)))return name
 if(parts.length===3&&!/(?:ич|на|оглы)$/i.test(parts[2]))return name
 return [parts[1],parts[2],parts[0]].filter(Boolean).join(' ')
}
const value=(node,name)=>String(children(node,name)[0]?.textContent||'').normalize('NFC').replace(/\s+/g,' ').trim().slice(0,240)
const open=/^https?:\/\/opds-spec\.org\/acquisition\/open-access\/?$/
const formats=new Map([['application/fb2+zip','fb2.zip'],['application/x-fictionbook+xml','fb2'],
 ['application/epub+zip','epub'],['application/x-mobipocket-ebook','mobi'],['application/pdf','pdf']])
const blocked=/заблокирова|недоступ|запрещ|невозмож|ограничен|blocked|not available|restricted|unavailable|all rights reserved|все права защищены/i
const excerpt=/\b(?:excerpt|preview|sample)\b|фрагмент|отрывок|ознакомительн|демоверси[яи]/iu
export const coolConfig={id:'coollib',label:'КулЛиб',site:'https://coollib.net'}
function local(href,site){
 if(!href||href.length>1000)return
 const url=URL.parse(href,site)
 if(!url||url.origin!==site||url.username||url.password||url.search||url.hash)return
 return url
}
function atomFeed(xml){
 if(xml.length>2000000||/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Неподдерживаемый ответ OPDS.')
 const doc=new DOMParser({onError:level=>{if(level!=='warning')throw Error('Ошибка чтения OPDS.')}})
  .parseFromString(xml,'application/xml')
 const feed=doc.documentElement
 if(feed?.localName!=='feed'||feed.namespaceURI!=='http://www.w3.org/2005/Atom')throw Error('Не получен каталог книг.')
 return feed
}
export function parseFeed(xml,config,lang='ru'){
 const feed=atomFeed(xml)
 const rows=[]
 for(const entry of children(feed,'entry').slice(0,80)){
   const tag=value(entry,'id')
   const language=value(entry,'language').toLowerCase().split(/[-_]/)[0]
   const title=value(entry,'title')
   const author=children(entry,'author').map(n=>authorName(value(n,'name'))).filter(Boolean).join(', ').slice(0,240)
   if(!title||!author||!/^[a-z]{2}$/.test(language)||lang!=='all'&&lang!==language||
      excerpt.test(title)||children(entry,'rights').some(n=>blocked.test(n.textContent)))continue
   const links=children(entry,'link')
   const page=local(links.find(n=>n.getAttribute('rel')==='alternate'&&n.getAttribute('type')==='text/html')?.getAttribute('href'),config.site)
   const id=page?.pathname.match(/^\/b\/([1-9]\d{0,11})$/)?.[1]
   if(!id||tag!=='tag:book:'+id&&!config.bookTag?.test(tag))continue
   const declared=value(entry,'format').toLowerCase()
   const options=[]
   for(const link of links){
     if(!open.test(link.getAttribute('rel'))||excerpt.test(link.getAttribute('title')||''))continue
     const kind=link.getAttribute('type')?.toLowerCase().split(';')[0].trim()
     const url=local(link.getAttribute('href'),config.site)
     if(!url||!url.pathname.startsWith(page.pathname+'/'))continue
     const path=url.pathname.slice(page.pathname.length+1)
     const fmt=config.format?config.format(path,kind,declared):formats.get(kind)
     if(!fmt||!config.format&&path!==fmt.split('.')[0])continue
     options.push({url:url.href,format:fmt})
   }
   if(!options.length)continue
   const selected=['fb2.zip','fb2','epub','mobi','pdf','djvu','djvu.zip'].map(t=>options.find(o=>o.format===t)).find(Boolean)
   if(!selected)continue
   const year=value(entry,'issued').match(/^\d{4}/)?.[0]
   const row={link:selected.url,key:id,book:{id:config.id+'-'+id,source:config.id,language,title,author,
       year,format:selected.format,complete:true,url:page.href,readUrl:'/api/files/'+config.id+'/'+id}}
   if(config.relations)row.relations=config.relations(links)
   rows.push(row)
 }
 return rows
}
async function searchFeed(config,get,q,signal,lang){
 const url=new URL(config.site+'/opds/opensearch')
 url.search=new URLSearchParams({searchTerm:q,searchType:'books',pageNumber:0})
 let data
 const options={signal,headers:{Accept:'application/atom+xml, application/xml'}}
 try{data=await get(url,2e6,options)}
 catch(error){
   if(![502,503,504].includes(error.status))throw error
   const alternate=new URL('/opds/search',config.site)
   alternate.search='?searchType=books&searchTerm='+encodeURIComponent(q)
   data=await get(alternate,2e6,options)
 }
 const query=norm(q)
 return parseFeed(data.toString(),config,lang)
   .filter(({book})=>query.split(' ').every(t=>norm(book.title).includes(t)))
   .sort(({book:a},{book:b})=>Number(norm(b.title)===query)-Number(norm(a.title)===query)||a.title.length-b.title.length)
}
export function opdsCatalog(config,{get=boundedFetch,download=webBytes}={}){
 const offered=new Map()
 let active=0
 return {
   id:config.id,label:config.label,timeout:config.timeout||20000,scoped:!!config.scoped,
   async search(q,signal,lang='ru',related,meta={}){
     if(!(config.languages||['ru','all','uk','en']).includes(lang)||q.trim().length<(config.minQuery||3))return []
     if(active>=3)throw Error('Каталог занят.')
     active++
     let entries
     try{
       entries=await (config.searchFeed||searchFeed)(config,get,q,signal,lang,meta.context)
       signal?.throwIfAborted()
     }finally{active--}
     const result=[]
     for(const {link,key,book} of entries){
       if(offered.size>=2000)offered.delete(offered.keys().next().value)
       offered.set(key,{link,format:book.format,expires:Date.now()+3600000})
       result.push(book)
     }
     return result
   },
   async download(key,signal){
     const entry=offered.get(key)
     if(!entry||entry.expires<Date.now())throw Object.assign(Error('Обновите поиск, чтобы проверить доступность книги.'),{code:'EXPIRED_EDITION'})
     const bytes=await download(entry.link,{signal:timed(signal,45000),limit:MAX_BOOK,hosts:u=>
       config.allowedFile?config.allowedFile(u,entry,key):u.origin===config.site&&/^\/b(?:\.(?:fb2|epub|pdf|mobi))?\//i.test(u.pathname)})
     const prefix=bytes.subarray(0,640).toString()
     const valid=config.validFile?config.validFile(bytes,entry.format):
       entry.format==='fb2'?/<FictionBook\b/i.test(prefix):entry.format==='pdf'?prefix.startsWith('%PDF-'):
       entry.format==='mobi'?bytes.subarray(60,68).toString()==='BOOKMOBI':bytes[0]===80&&bytes[1]===75
     if(!valid)throw Error('Источник не выдал полный файл книги.')
     return {bytes}
   }
 }
}
export const coollib=opdsCatalog(coolConfig)
