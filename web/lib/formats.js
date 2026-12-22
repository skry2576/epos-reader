const MiB = 1024 * 1024
export const MAX_BOOK = 64 * MiB
export const MAX_TORRENT = 4 * MiB
export const MAX_ARCHIVE = 256 * MiB
export const bookTypes=['epub','fb2','mobi','azw3','azw','prc','txt','text','html','htm','xhtml','md','markdown','rtf','docx','odt','pdf','djvu','djv','cbz','zip']
export const fileAccept=[...bookTypes,'torrent'].map(t=>'.'+t).join(',')
export const extension=path=>(String(path).match(/\.([a-z\d]+)$/i)?.[1]||'').toLowerCase()
export const formatOf=path=>/\.fb2\.zip$/i.test(path)?'fb2.zip':extension(path)
export const bookName=path=>path.split('/').at(-1).replace(/\.(?:fb2\.)?[a-z0-9]+$/i,'').replaceAll('_',' ').trim()
export const isBook=path=>bookTypes.includes(extension(path))&&!/(?:^|\/)(?:__MACOSX|\.|~\$)|(?:^|\/)(?:readme|license|links|info|описание|оглавление|содержание|ссылки|прочти меня|реклама|stub|cover)\.(?:txt|htm[l]?|md|rtf|pdf)$|_(?:hocr|scandata|chocr|abbyy|meta)\.[^.]+$|_(?:jp2|tiff|page_numbers)\.zip$/iu.test(path)
export const formatRank=path=>['epub','fb2','fb2.zip','azw3','mobi','azw','prc','docx','odt','rtf','html','htm','xhtml','txt','md','markdown','text','pdf','djvu','djv','cbz','zip'].indexOf(formatOf(path))
export function bookEntries(items,term=''){
 const key=v=>v.toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
 const words=key(term).split(' ').filter(Boolean)
 const named=items.filter(item=>isBook(item.name)&&item.size>0&&item.size<=MAX_BOOK)
 const score=item=>{
   const name=key(bookName(item.name))
   const match=words.length&&name===words.join(' ')?1000:words.filter(w=>name.includes(w)).length*100
   const partial=/(?:^| )(?:preview|sample|фрагмент|отрывок|аннотация|содержание|часть ознакомительная)(?: |$)/iu.test(name)
   return match-formatRank(item.name)-(partial?10000:0)
 }
 return named.sort((a,b)=>score(b)-score(a)||a.name.localeCompare(b.name,'ru',{numeric:true}))
}
export function readableBytes(n){
 return n>=MiB?(n/MiB).toFixed(1).replace('.',',')+' МБ':Math.max(1,Math.ceil(n/1024))+' КБ'
}
