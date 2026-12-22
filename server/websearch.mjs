import { createHash } from 'node:crypto'

function result(source,title,url) {
 try {
   const link=new URL(url)
   if(link.protocol!=='https:' || !title || link.username || link.password) return null
   const id=source+'-'+createHash('sha256').update(link.href).digest('hex').slice(0,24)
   return {id,source,title:title.slice(0,240),author:link.hostname,url:link.href}
 }catch{return null}
}
const decode = text => text?.replace(/<[^>]*>/g,'').replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').trim()
export function parseYandex(xml){
 if (/<error\b/.test(xml)) throw Error('Yandex Search rejected request')
 return Array.from(xml.matchAll(/<doc\b[^>]*>([\s\S]*?)<\/doc>/g),([,s])=>
   result('yandex', decode(s.match(/<title>([\s\S]*?)<\/title>/)?.[1]), decode(s.match(/<url>([\s\S]*?)<\/url>/)?.[1]))
 ).filter(Boolean).slice(0,12)
}
export const providers=[]
if(process.env.YANDEX_API_KEY && process.env.YANDEX_FOLDER_ID) providers.push({
 id:'yandex',label:'Яндекс', async search(query,signal){
  const res=await fetch('https://searchapi.api.cloud.yandex.net/v2/web/search',{
    method:'POST',signal,headers:{'Content-Type':'application/json',Authorization:'Api-Key '+process.env.YANDEX_API_KEY},
    body:JSON.stringify({query:{searchType:'SEARCH_TYPE_RU',queryText:query+' книга'},folderId:process.env.YANDEX_FOLDER_ID,responseFormat:'FORMAT_XML'})
  })
  if(!res.ok)throw Error('Yandex '+res.status)
  return parseYandex(Buffer.from((await res.json()).rawData,'base64').toString('utf8'))
 }
})
if(process.env.BRAVE_SEARCH_API_KEY) providers.push({
 id:'brave',label:'Brave Search', async search(query,signal){
   const params=new URLSearchParams({q:query+' книга',count:12,text_decorations:'false'})
   const res=await fetch('https://api.search.brave.com/res/v1/web/search?'+params,{signal,headers:{'X-Subscription-Token':process.env.BRAVE_SEARCH_API_KEY}})
   if(!res.ok)throw Error('Brave '+res.status)
   return ((await res.json()).web?.results||[]).map(x=>result('brave',x.title,x.url)).filter(Boolean)
 }
})
