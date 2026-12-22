import {catalog,findRows,searchable,available} from './index-cache.mjs'
import {boundedFetch,timed} from './network.mjs'
import {MAX_BOOK,MAX_TORRENT,formatOf} from '../web/lib/formats.js'
import {plain,torrentBook,verifyTorrent,eligible,fetchSelected,unsupported} from './tracked-books.mjs'

const site='https://academictorrents.com'
const tag=(text,key)=>plain(text.match(new RegExp('<'+key+'>([\\s\\S]*?)</'+key+'>','i'))?.[1])
export function academicRows(xml){
 const rows=[]
 for(const [,item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)){
   const name=tag(item,'title')
   const hash=tag(item,'infohash'),size=Number(tag(item,'size'))
   if(!name||unsupported.test(name)||!/^[a-f0-9]{40}$/.test(hash)||size<=0||size>MAX_BOOK||
      tag(item,'link')!==site+'/details/'+hash||
      tag(item,'category')!=='Paper'&&!/\.(pdf|epub|fb2|djvu)$/i.test(name))continue
   const language=/Russian Edition|[а-яё]/i.test(name)?'ru':/German Edition/i.test(name)?'de':/French Edition/i.test(name)?'fr':
     /Ukrainian Edition/i.test(name)?'uk':/Chinese|Spanish|Japanese|Italian|Portuguese|Arabic|Korean|[\u3400-\u9fff]/i.test(name)?'other':'en'
   const title=name.replace(/(?:\s+- \w+ Edition)?\s*\((?:PDF|EPUB|MOBI)\)$|\.(?:pdf|epub|fb2|djvu)$/i,'').trim()
   rows.push({title,hash,language,author:'Автор не указан'})
 }
 return rows
}
const index=catalog('academic-v1',async()=>academicRows((await boundedFetch(site+'/database.xml',15e6,{signal:AbortSignal.timeout(30000)})).toString()),{prepare:searchable})
async function verified(hash,signal){
 const raw=await boundedFetch(site+'/download/'+hash+'.torrent',MAX_TORRENT,{signal:timed(signal,5500)})
 const torrent=verifyTorrent(raw,hash)
 const files=eligible(torrent)
 if(files.length!==1||!['epub','pdf','mobi','fb2','djvu','azw3','docx','odt'].includes(formatOf(files[0].name)))
   throw Error('Раздача не содержит отдельной книги.')
 return {torrent,file:files[0]}
}
export const academic={
 id:'academic',label:'Academic Torrents',torrent:true,warm:index,
 async search(q,signal,lang='ru'){
   const matches=findRows(await index(),q,lang,3)
   return available(matches,async row=>{
     const {file}=await verified(row.hash,signal)
     return torrentBook({...row,source:'academic',url:site+'/details/'+row.hash},row.hash,formatOf(file.name))
   })
 },
 async download(hash,signal,allowPeers){
   if(!/^[a-f0-9]{40}$/.test(hash)||!(await index()).some(row=>row.hash===hash))throw Error('Нет такой раздачи.')
   const {torrent,file}=await verified(hash,signal)
   return fetchSelected(torrent,file.index,signal,allowPeers)
 }
}
