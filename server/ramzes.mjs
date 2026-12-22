import {catalog,norm,DAY} from './index-cache.mjs'
import {boundedFetch,clientName,limitedBody,timed} from './network.mjs'
import {MAX_BOOK} from '../web/lib/formats.js'

const site='https://ramzeslibrary.com'
const valid=slug=>/^[a-z0-9][a-z0-9-]{0,190}-\d{1,9}$/.test(slug)
const letters=Object.fromEntries([...'абвгдежзийклмнопрстуфхцчшщъыьэюя'].map((c,i)=>
 [c,'a b v g d e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya'.split(' ')[i]]))
export const latin=s=>norm(s).replace(/[а-я]/g,ch=>letters[ch]).replaceAll('_','')
const flat=s=>s.replaceAll('y','i').replaceAll('kh','h').replaceAll('shch','sch')
const raw=async (url,limit)=> (await boundedFetch(url,limit,{signal:AbortSignal.timeout(30000)})).toString()
const links=body=>[...body.matchAll(/<loc>https:\/\/ramzeslibrary\.com\/sitemaps\/(sitemap-\d+\.xml)<\/loc>/g)].map(m=>m[1])
export function sitemapBooks(body){
 return [...body.matchAll(/<loc>https:\/\/ramzeslibrary\.com\/book\/([a-z0-9-]{1,201})<\/loc>/g)].map(m=>m[1]).filter(valid)
}
const index=catalog('ramzes-v1',async()=>{
 const pages=links(await raw(site+'/sitemap.xml',250000))
 if(!pages.length||pages.length>40)throw Error('Не найден индекс.')
 const list=new Set()
 // Read only the public sitemap. Never crawl the books or their chapters.
 for(const page of pages){
   const data=await raw(site+'/sitemaps/'+page,16*1024*1024)
   for(const slug of sitemapBooks(data))list.add(slug)
 }
 return [...list]
},{ttl:7*DAY,prepare:rows=>rows.map(slug=>({slug,key:flat(slug.replace(/-\d+$/,'').replaceAll('-',' '))}))})

export function matchSlugs(rows,query){
 const q=flat(latin(query))
 if(q.length<3)return []
 const words=q.split(' ')
 const found=[]
 for(const {key,slug} of rows){
   if(!words.every(term=>key.includes(term)))continue
   const weight=key.endsWith(' '+q)?4:key.startsWith(q+' ')?3:(' '+key+' ').includes(' '+q+' ')?2:1
   found.push({slug,weight})
 }
 return found.sort((a,b)=>b.weight-a.weight||a.slug.length-b.slug.length).slice(0,4).map(r=>r.slug)
}
export function ramzesBook(page,slug){
 if(!valid(slug))return
 const url=site+'/book/'+slug
 const blocks=page.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)
 for(const block of blocks){
   let b
   try{b=JSON.parse(block[1])}catch{continue}
   if(b['@type']!=='Book'||b.url!==url||!b.name||b.inLanguage!=='ru'||b.isAccessibleForFree!==true||
      !/^https:\/\/creativecommons\.org\/publicdomain\/(mark|zero)\/1\.0\/?$/.test(b.license)||
      !page.includes('action="'+url+'/download/epub"')||/отрывок|фрагмент|аннотация/iu.test(b.name))continue
   const author=[b.author].flat().map(a=>a?.name).filter(Boolean).join(', ')
   if(!author)return
   return {id:'ramzes-'+slug.split('-').at(-1),title:b.name,author,url,language:'ru',complete:true,
     format:'epub',readUrl:'/api/files/ramzes/'+slug}
 }
}
async function info(slug,signal){
 const url=site+'/book/'+slug
 const page=await fetch(url,{signal,redirect:'error',headers:{'User-Agent':clientName}})
 if(!page.ok){await page.body?.cancel();throw Error('Карточка книги недоступна.')}
 const body=(await limitedBody(page.body,2*1024*1024)).toString()
 return {book:ramzesBook(body,slug),body,page}
}
const cards=new Map()
async function details(slug,signal){
 if(cards.get(slug)?.until>Date.now())return cards.get(slug).book
 const {book}=await info(slug,signal)
 if(cards.size>=600)cards.delete(cards.keys().next().value)
 cards.set(slug,{book,until:Date.now()+DAY})
 return book
}
let downloading=false
export const ramzes={
 id:'ramzes',label:'Рамзес',warm:index,
 async search(q,signal,lang='ru'){
   if(!['ru','all'].includes(lang)||!/[а-яё]/i.test(q))return []
   const names=matchSlugs(await index(),q)
   const books=[]
   let errors=0
   // Look up only a few matching catalogue cards after an explicit query.
   for(const slug of names){
     signal?.throwIfAborted()
     try{
       const book=await details(slug,timed(signal,2500))
       if(book)books.push(book)
       if(books.length===3)break
     }catch{errors++}
   }
   if(errors&&errors===names.length)throw Error('Библиотека не ответила.')
   return books
 },
 async download(slug,signal){
   if(!valid(slug)||!(await index()).some(b=>b.slug===slug))throw Error('Книги нет в каталоге.')
   if(downloading)throw Error('Дождитесь окончания загрузки из этой библиотеки.')
   downloading=true
   try{
     // Submit the site's own free EPUB form. Keep its anonymous session for this
     // one request only. No stored cookies, logged-in accounts, retries or redirects.
     const {book,body,page}=await info(slug,signal)
     if(!book)throw Error('Издание больше недоступно.')
     const form=body.split('action="'+book.url+'/download/epub"')[1]?.split('</form>')[0]
     const token=form?.match(/name="_token"\s+value="([^"]+)"/)?.[1]
     const cookie=page.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
     if(!cookie||!token)throw Error('Проверьте доступность EPUB.')
     const res=await fetch(book.url+'/download/epub',{signal,method:'POST',redirect:'error',
       headers:{'User-Agent':clientName,cookie,referer:book.url},body:new URLSearchParams({_token:token})})
     if(!res.ok||!res.headers.get('content-type')?.startsWith('application/epub+zip')){
       await res.body?.cancel()
       throw Error(res.status===429?'Библиотека ограничила число скачиваний. Попробуйте позже.':'Библиотека не выдала EPUB.')
     }
     const bytes=await limitedBody(res.body,MAX_BOOK)
     if(bytes[0]!==80||bytes[1]!==75)throw Error('Повреждён EPUB.')
     return {bytes}
   }finally{downloading=false}
 }
}
