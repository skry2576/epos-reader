// Keep expensive binary decoders in a disposable worker. The UI imposes a deadline.
let documentDjvu
export async function mobiData(file) {
 const head=new Uint8Array(await file.slice(0,90).arrayBuffer())
 const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength)
 if(head.length<86)throw Error('Повреждён заголовок MOBI.')
 const count=view(head).getUint16(76)
 const start=view(head).getUint32(78)
 if(!count||start<78+count*8||start+40>file.size)throw Error('Повреждено оглавление MOBI.')
 const record=new Uint8Array(await file.slice(start,start+48).arrayBuffer())
 if(new TextDecoder().decode(record.subarray(16,20))!=='MOBI')throw Error('Не найден заголовок MOBI.')
 if(view(record).getUint16(12)!==0)throw Error('Эта книга защищена. Нужен файл без DRM.')
 if(view(record).getUint32(4)>32*1024*1024)throw Error('Слишком большой текст MOBI.')
 const {initKf8File,initMobiFile}=await import('/vendor/mobi.mjs')
 const parse=view(record).getUint32(36)>=8?initKf8File:initMobiFile
 let doc
 try{
   doc=await parse(file)
   const spine=doc.getSpine(),meta=doc.getMetadata()
   if(!spine.length||spine.length>1500)throw Error('Не удалось прочитать оглавление MOBI.')
   const parts=[]
   let total=0
   for(const part of spine){
     // We only need the plain chapter markup. The library's layout converter
     // also rewrites external resources and expects every KF8 to have a <body>.
     const html=part.text??(part.skel&&typeof doc.loadText==='function'?doc.loadText(part):doc.loadChapter(String(part.id))?.html)
     if(typeof html!=='string')throw Error('В MOBI отсутствует текст главы.')
     if((total+=html.length)>28*1024*1024)throw Error('Слишком большой текст MOBI.')
     parts.push(html)
   }
   return {meta,parts}
 }finally{doc?.destroy()}
}
export async function decode({mode,file,page}){
 if(mode==='library'){
   const [{default:init},{readLibraryDB}]=await Promise.all([import('/vendor/library-sql.mjs'),import('./library-db.js')])
   const SQL=await init()
   return readLibraryDB(SQL,new Uint8Array(await file.arrayBuffer()))
 }
 if(mode==='mobi')return mobiData(file)
 if(mode==='djvu'){
   const {default:DjVuDocument}=await import('/vendor/djvu.mjs')
   documentDjvu=new DjVuDocument(await file.arrayBuffer())
   if(!documentDjvu.isBundled())throw Error('Для DjVu нужен единый файл со всеми страницами.')
   const count=documentDjvu.getPagesQuantity()
   if(!count||count>3000)throw Error('В DjVu должно быть от 1 до 3000 страниц.')
   return count
 }
 if(mode==='page'){
   const p=await documentDjvu.getPage(page+1)
   const w=p.getWidth(),h=p.getHeight()
   if(!w||!h||w>16000||h>16000||w*h>20000000)throw Error('Слишком большое изображение страницы.')
   return p.getImageData()
 }
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
 self.onmessage=async({data})=>{
   try{
     const result=await decode(data)
     self.postMessage({result},result?.data?.buffer?[result.data.buffer]:[])
   }catch(e){
     self.postMessage({error:/^[А-ЯЁ]/.test(e?.message)?e.message:data.mode==='library'?'Не удалось открыть базу читалки. Проверьте резервную копию.':'Не удалось прочитать '+(data.mode==='mobi'?'MOBI':'DjVu')+'. Проверьте файл.'})
   }
 }
}
