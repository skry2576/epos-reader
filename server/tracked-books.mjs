import {torrentInfo} from '../web/lib/torrent.js'
import {bookEntries,bookName,formatOf,MAX_TORRENT} from '../web/lib/formats.js'
import {getTorrentBook,sha1} from './torrent-file.mjs'
import {norm} from './index-cache.mjs'

export const unsupported=/(?:аудиокниг|фрагмент|отрывок|ознакомительн|незаверш[её]н|семпл|сэмпл)|(?:^|[^a-zа-я0-9])(?:demo|sample|preview|excerpt|mp[34]|мр[34]|flac|m4b|aac|ogg|wav|avi|mkv|bdrip|webrip|exe|apk)(?:$|[^a-zа-я0-9])/iu
export const bookFormat=/(?:^|[\s,./\[(])(?:fb2|epub|mobi|azw3|rtf|txt|docx|odt|pdf|djvu|cbz)(?:$|[\s,./\])])/i
export function plain(text=''){
 return text.replace(/<[^>]*>/g,'').replace(/&(?:[a-z]+|#\d+|#x[\da-f]+);/gi,entity=>{
   const code=entity[1]==='#'?Number(entity.slice(2,-1).replace(/^x/,'0x')):0
   return code>0&&code<0x110000?String.fromCodePoint(code):
     ({'&amp;':'&','&quot;':'"','&lt;':'<','&gt;':'>','&nbsp;':' ','&laquo;':'«','&raquo;':'»','&mdash;':'—','&ndash;':'–'}[entity]||' ')
 }).replace(/\s+/g,' ').trim()
}
export const hasBook=title=>bookFormat.test(title)&&!unsupported.test(title)
export const torrentBook=(row,key,format)=>({
 source:row.source,id:row.source+'-'+key.replace('/','-'),title:row.title,author:row.author||'Автор не указан',
 url:row.url,language:row.language,year:row.year,complete:true,format,torrent:true,
 ...(row.seeders!=null?{seeders:row.seeders}:{}),readUrl:'/api/files/'+row.source+'/'+key
})
export function verifyTorrent(bytes,hash){
 if(bytes.length>MAX_TORRENT)throw Error('Слишком большая раздача.')
 const torrent=torrentInfo(bytes)
 if(torrent.private||!torrent.books.length||!torrent.trackers.length&&!torrent.seeds.length||
   sha1(torrent.rawInfo).toString('hex')!==hash.toLowerCase())throw Error('Не удалось проверить раздачу.')
 return torrent
}
export function eligible(torrent){
 return bookEntries(torrent.books.filter(item=>!unsupported.test(item.name)&&formatOf(item.name)!=='zip'))
}
export function uniqueFiles(torrent){
 const byName=new Map()
 for(const file of eligible(torrent)){
   const key=norm(bookName(file.name).replace(/[. ]\d{5,}$/,''))
   if(!byName.has(key))byName.set(key,file)
 }
 return [...byName.values()]
}
export async function fetchSelected(torrent,index,signal,allowPeers){
 if(!eligible(torrent).some(f=>f.index===index))throw Error('В раздаче не найден файл книги.')
 if(!torrent.seeds.length&&!allowPeers)throw Error('Откройте раздачу на устройстве с локальным сервером читалки.')
 return getTorrentBook(torrent,index,{signal,allowPeers})
}
export function releaseTitle(raw){
 const title=plain(raw)
 if(!hasBook(title))return
 const year=title.match(/[(\[]((?:19|20)\d{2})(?:[–-]\d{4})?[\])]/)?.[1]
 const description=title.replace(/\s*\[(?=[^[]*(?:FB2|EPUB|MOBI|AZW3|RTF|TXT|DOCX|ODT|PDF|DJVU|CBZ)\b)[^\]]*\].*$/i,'')
   .replace(/\s*\((?:1[0-9]{3}|20\d\d)(?:[^\)]{0,20})\)\s*[^()]*$/,'')
   .replace(/\s+(?:FB2|EPUB|MOBI|AZW3|RTF|TXT|DOCX|ODT|PDF|DJVU|CBZ)\b.*$/i,'').trim()
 const split=description.match(/^(.{2,145}?)\s+[-–—]\s+(.+)$/)
 const author=split?.[1]||'Автор не указан'
 const name=(split?.[2]||description).trim()
 if(!name||name.length>240)return
 return {title:name,author,year}
}
