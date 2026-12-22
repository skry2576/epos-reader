import {catalog,findRows,searchable} from './index-cache.mjs'
import {boundedFetch,timed} from './network.mjs'
import {MAX_BOOK} from '../web/lib/formats.js'

// Official mirrors serve both the offline catalogue and the original EPUBs.
const mirrors=['https://mirror.cs.odu.edu/gutenberg-epub/','https://gutenberg.pglaf.org/cache/epub/']
async function mirror(path,limit,signal){
 let error
 for(const site of mirrors){
   signal?.throwIfAborted()
   try{
     const data=await boundedFetch(site+path,limit,{signal:timed(signal,30000)})
     if(path.endsWith('.epub')?data[0]===80&&data[1]===75:data.subarray(0,10).toString()==='Text#,Type')return data
   }catch(e){error=e}
 }
 throw error||Error('Зеркала библиотеки недоступны.')
}
function* records(text){
 let line=[],field='',quote=false
 for(let i=0;i<text.length;i++){
   const c=text[i]
   if(c==='"'){
     if(quote&&text[i+1]==='"'){field+='"';i++}
     else quote=!quote
   }else if(!quote&&(c===','||c==='\n')){
     line.push(field.trim())
     field=''
     if(c==='\n'){yield line;line=[]}
   }else if(line.length<6)field+=c
 }
 if(quote)throw Error('Повреждён каталог.')
 if(field||line.length)yield [...line,field]
}
export function gutenbergRows(csv){
 const result=[]
 for(const [num,type,,title,lang,authors] of records(csv)){
   if(!/^\d{1,7}$/.test(num)||type!=='Text'||!title||!lang)continue
   const author=authors?.split(';').slice(0,2).map(s=>s.trim().replace(/,\s*(?:ca\.\s*)?\d{3,4}.*$/,'').replace(/^([^,]+), (.+)$/,'$2 $1')).join(', ')||'Автор не указан'
   const languages=lang.split(/[,; ]+/).filter(key=>/^[a-z]{2}$/.test(key))
   const language=languages.includes('ru')?'ru':languages[0]
   if(!language)continue
   result.push({num,title:title.replace(/\s+/g,' ').slice(0,240),language,author:author.slice(0,240)})
 }
 return result
}
const index=catalog('gutenberg-v1',async()=>gutenbergRows((await mirror('feeds/pg_catalog.csv',36*1024*1024)).toString()),{prepare:searchable})
export const gutenberg={
 id:'gutenberg',label:'Project Gutenberg',warm:index,
 async search(q,signal,lang='ru'){
   const rows=findRows(await index(),q,lang)
   signal?.throwIfAborted()
   return rows.map(({num,title,author,language})=>({id:'pg-'+num,title,author,language,format:'epub',complete:true,
     url:'https://www.gutenberg.org/ebooks/'+num,readUrl:'/api/files/gutenberg/'+num}))
 },
 async download(num,signal){
   if(!/^\d{1,7}$/.test(num)||!(await index()).some(b=>b.num===num))throw Error('Книги нет в каталоге.')
   return {bytes:await mirror(num+'/pg'+num+'.epub',MAX_BOOK,signal)}
 }
}
