import {catalog,findRows,searchable,available,DAY} from './index-cache.mjs'
import {boundedFetch,timed} from './network.mjs'
import {MAX_BOOK} from '../web/lib/formats.js'

async function json(url,limit,signal){
 return JSON.parse((await boundedFetch(url,limit,{signal:timed(signal,24000)})).toString())
}
const drama='https://dracor.org'
const sets={ru:'rus',uk:'u',de:'ger'}
export function dramaRows(doc,lang){
 if(doc.name!==sets[lang]||doc.licence!=='CC0'||!Array.isArray(doc.plays))return []
 return doc.plays.filter(p=>p.language===lang&&p.title&&/^[a-z0-9-]{1,180}$/.test(p.name)&&/^[a-z]+\d+$/.test(p.id)).map(p=>({
   slug:p.name,id:'dracor-'+p.id,language:lang,title:p.title,author:p.authors?.map(a=>a.fullname).filter(Boolean).join(', ')||'Автор не указан',
   year:p.yearNormalized||undefined
 }))
}
const corpora=Object.fromEntries(Object.entries(sets).map(([lang,name])=>[lang,catalog('dracor-'+name,
 async()=>dramaRows(await json(drama+'/api/v1/corpora/'+name,4e6),lang),{prepare:searchable,ttl:7*DAY})]))
export const dracor={
 id:'dracor',label:'DraCor',downloads:true,warm:corpora.ru,
 async search(q,signal,lang='ru'){
   const languages=lang==='all'?Object.keys(sets):[lang].filter(v=>Object.hasOwn(sets,v))
   return (await Promise.all(languages.map(async code=>{
     const rows=findRows(await corpora[code](),q,code)
     signal?.throwIfAborted()
     return rows.map(({id,slug,title,author,year,language})=>({id,title,author,year,language,complete:true,format:'tei',
       url:drama+'/'+sets[code]+'/'+slug,readUrl:drama+'/api/v1/corpora/'+sets[code]+'/plays/'+slug+'/tei'}))
   }))).flat()
 }
}

const wolne='https://wolnelektury.pl'
const slugOk=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,185}$/.test(s)
const wolneData=catalog('wolne-v1',async()=>{
 const all=await json(wolne+'/api/books/',12e6)
 return all.filter(x=>slugOk(x.slug)&&x.title&&x.author).map(({title,author,slug})=>({title,author,slug}))
},{ttl:3*DAY,prepare:searchable})
export function wolneBook(data,slug,lang){
 if(!slugOk(slug)||data.url!==wolne+'/katalog/lektura/'+slug+'/'||!data.title||data.epub!==wolne+'/media/book/epub/'+slug+'.epub')return
 const language={pol:'pl',rus:'ru',eng:'en',ukr:'uk',deu:'de',ger:'de',fra:'fr',fre:'fr'}[data.language]
 if(!language||lang!=='all'&&language!==lang)return
 const author=data.authors?.map(a=>a.name).filter(Boolean).join(', ')
 if(!author)return
 return {id:'wl-'+slug.slice(0,95),language,title:data.title,author,format:'epub',complete:true,
   url:wolne+'/katalog/lektura/'+slug+'/',readUrl:'/api/files/wolne/'+slug}
}
async function wlItem(s,signal){
 return json(wolne+'/api/books/'+s+'/',750000,signal)
}
export const wolneLektury={
 id:'wolne',label:'Wolne Lektury',warm:wolneData,
 async search(q,signal,lang='ru'){
   const books=findRows(await wolneData(),q,'all',4)
   return available(books,async b=>wolneBook(await wlItem(b.slug,signal),b.slug,lang))
 },
 async download(slug,signal){
   if(!slugOk(slug)||!(await wolneData()).some(item=>item.slug===slug))throw Error('Книги нет в каталоге.')
   const data=await wlItem(slug,signal)
   if(!wolneBook(data,slug,'all'))throw Error('Файл издания недоступен.')
   const bytes=await boundedFetch(data.epub,MAX_BOOK,{signal})
   if(bytes[0]!==80||bytes[1]!==75)throw Error('Повреждён EPUB.')
   return {bytes}
 }
}
