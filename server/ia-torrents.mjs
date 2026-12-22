import {createHash} from 'node:crypto'
import {allowed,languageOf,languageFilters,flag} from './archive-open.mjs'
import {archiveTorrent,sha1} from './torrent-file.mjs'
import {boundedFetch,webBytes,timed} from './network.mjs'
import {bookEntries,formatOf,MAX_BOOK,MAX_TORRENT} from '../web/lib/formats.js'

const site='https://archive.org'
const valid=id=>typeof id==='string'&&/^[a-z\d][a-z\d._-]{0,99}$/i.test(id)
const list=value=>value==null?[]:[value].flat()
const clean=value=>list(value).filter(x=>typeof x==='string').map(x=>x.replace(/<[^>]+>/g,'').trim()).slice(0,3).join(', ').slice(0,240)
const unlisted=f=>flag(f.private)||flag(f.restricted)||flag(f['access-restricted-item'])||flag(f['access-restricted'])
const checksum=s=>typeof s==='string'&&/^[\da-f]{40}$/i.test(s)
const freeLicense=/^https?:\/\/creativecommons\.org\/(?:publicdomain\/(?:mark|zero)\/1\.0|licenses\/by(?:-nc)?(?:-sa)?\/(?:[1234]\.0|2\.5))\/?$/i
const publicCollections=new Set(['gutenberg','prelinger','universallibrary','americana','toronto','opensource_textbooks','biodiversity','europeanlibraries','millionbooks'])
function freelyOffered(item,lang){
 if(!item||!allowed(item,lang,true))return false
 const licence=list(item.licenseurl)
 return licence.length===1?freeLicense.test(licence[0]):
   !licence.length&&list(item.collection).some(c=>publicCollections.has(c))&&Number(item.year||String(item.date||'').slice(0,4))>0&&Number(item.year||String(item.date).slice(0,4))<1930
}

export function archiveChoice(data,id,lang='all'){
 const m=data?.metadata
 if(!valid(id)||m?.identifier!==id||m.mediatype!=='texts'||!freelyOffered(m,lang)||
    flag(data.is_dark)||flag(data.is_lendable)||flag(data.lendingInfo?.is_lendable)||flag(data.lendingInfo?.is_printdisabled)||!Array.isArray(data.files))return
 const files=data.files.filter(f=>f&&!unlisted(f)&&typeof f.name==='string'&&f.name.isWellFormed()&&
   f.name.length<=255&&!/[\\/?#%\p{Cc}]/u.test(f.name)&&/^[1-9]\d{0,8}$/.test(f.size)&&checksum(f.sha1))
 const torrent=files.find(f=>f.name===id+'_archive.torrent'&&f.format==='Archive BitTorrent'&&+f.size<=MAX_TORRENT)
 if(!torrent)return
 const title=clean(m.title),author=clean(m.creator)
 if(!title||!author||/\b(?:sample|excerpt|preview)\b|фрагмент|отрывок/iu.test(title))return
 const options=bookEntries(files.filter(f=>!/(?:sample|preview|excerpt|фрагмент|отрывок|_text\.pdf|_bw\.pdf)/iu.test(f.name)))
 const usable=options.filter(f=>{
   const fmt=formatOf(f.name)
   if(fmt==='txt')return f.format==='DjVuTXT'||f.source==='original'
   return ['epub','fb2','fb2.zip','mobi','azw3','pdf','djvu'].includes(fmt)&&f.source==='original'
 })
 // Never present one volume of a collection as though it were the whole work.
 const selected=usable.find(f=>usable.filter(x=>formatOf(x.name)===formatOf(f.name)).length===1)
 if(!selected)return
 const format=formatOf(selected.name)
 const token=createHash('sha256').update(id+'/'+selected.name).digest('base64url').slice(0,24)
 const year=String(m.year||m.date||'').match(/^\d{4}/)?.[0]
 return {file:selected,torrent,book:{
   id:'iat-'+token,source:'iatorrent',title,author,language:languageOf(m),year,format,complete:true,
   url:site+'/details/'+id,readUrl:'/api/files/iatorrent/'+id+'/'+token
 }}
}
async function json(url,signal){
 return JSON.parse((await boundedFetch(url,3_000_000,{signal})).toString())
}
async function choice(id,lang,signal){
 if(!valid(id))return
 return archiveChoice(await json(site+'/metadata/'+id,signal),id,lang)
}
async function search(query,signal,lang='ru'){
 const tokens=query.match(/[\p{L}\p{M}\p{N}]+/gu)?.slice(0,10)
 if(!tokens?.length||lang!=='all'&&!languageFilters[lang])return []
 const criteria=['mediatype:texts','format:"Archive BitTorrent"','-access-restricted-item:true','-collection:inlibrary','-collection:printdisabled',
  '(licenseurl:* OR year:[1000 TO 1929])']
 if(lang!=='all')criteria.push('('+languageFilters[lang].map(code=>'language:'+code).join(' OR ')+')')
 for(const term of tokens){
   const variants=[term]
   if(/[бвгджзклмнпрстфхцчшщ]$/i.test(term))variants.push(term+'ъ')
   criteria.push('('+variants.flatMap(w=>['title:"'+w+'"','creator:"'+w+'"']).join(' OR ')+')')
 }
 const url=new URL(site+'/advancedsearch.php')
 url.search=new URLSearchParams({q:criteria.join(' AND '),rows:32,output:'json'})
 for(const field of ['identifier','licenseurl','collection','language','year','access-restricted-item'])url.searchParams.append('fl[]',field)
 const info=await json(url,signal)
 const docs=info?.response?.docs
 if(!Array.isArray(docs))throw Error('Не удалось проверить индекс раздач.')
 const ids=[...new Set(docs.filter(v=>valid(v?.identifier)&&freelyOffered(v,lang)).map(v=>v.identifier))].slice(0,5)
 const result=await Promise.allSettled(ids.map(id=>choice(id,lang,signal)))
 const books=result.flatMap(r=>r.value?[r.value.book]:[])
 if(!books.length&&result.some(r=>r.status==='rejected'))throw Error('Не удалось проверить файлы раздачи.')
 return books
}
async function download(key,signal){
 const [id,token,extra]=key.split('/')
 if(!valid(id)||!token||extra)throw Error('Неверный идентификатор раздачи.')
 const record=await choice(id,'all',signal)
 if(!record||record.book.id!=='iat-'+token)throw Error('Источник изменил условия доступа или файл книги.')
 try{return await archiveTorrent(id,record.file,timed(signal,40000))}
 catch {
   // No tracker or peer announcement is made for built-in archive searches.
   const file=record.file
   const bytes=await webBytes(site+'/download/'+id+'/'+encodeURIComponent(file.name),{
     signal,limit:Math.min(+file.size,MAX_BOOK),hosts:url=>url.protocol==='https:'&&(url.hostname==='archive.org'||url.hostname.endsWith('.archive.org'))
   })
   if(bytes.length!==+file.size||sha1(bytes).toString('hex')!==file.sha1)throw Error('Не удалось проверить полную копию книги.')
   return {bytes,transport:'https'}
 }
}
export const iaTorrents={id:'iatorrent',label:'Internet Archive',torrent:true,search,download}
