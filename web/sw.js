const VERSION='epos-v28'
const shell=['/','/index.html','/app.webmanifest','/base.css','/views/reader.css','/app.js','/lib/rank.js','/lib/ui.js','/lib/store.js','/lib/export.js','/lib/fileimport.js','/lib/wikibooks.js','/views/search.js','/views/reader.js','/views/shelf.js','/assets/mark.svg',...['lora','onest'].flatMap(name=>['latin','cyrillic'].map(lang=>'/assets/'+name+'-'+lang+'-wght-normal.woff2'))]
shell.push('/lib/library-db.js','/lib/reader-exports.js','/lib/reader-lua.js','/views/transfer.js','/lib/transfer.js','/lib/migrate.js','/data/series.js','/lib/series.js','/views/series.js','/lib/acquire.js','/lib/scan.js','/lib/pushdom.js','/lib/pdf.js','/lib/import.js','/lib/formats.js','/lib/zip.js','/lib/torrent.js','/lib/rtf.js','/lib/worker.js','/lib/decoder.js','/views/pages.js')
shell.push('/lib/discovery.js','/lib/search-text.js','/lib/series-query.js','/data/classics.js','/data/subjects.js','/lib/pagination.js','/data/release.js','/views/updates.js')
const vendors=['/vendor/library-sql.mjs','/vendor/mobi.mjs','/vendor/djvu.mjs','/vendor/pdf.min.mjs','/vendor/pdf.worker.min.mjs']
self.addEventListener('install',e=>e.waitUntil(caches.open(VERSION).then(c=>c.addAll(shell)).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('epos-')&&key!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim())))
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url)
 if(e.request.method!=='GET'||u.origin!==location.origin||(!shell.includes(u.pathname)&&!vendors.includes(u.pathname)))return
 e.respondWith((async()=>{
   const cache=await caches.open(VERSION)
   try{
     const response=await fetch(e.request)
     if(response.ok)await cache.put(u.pathname,response.clone())
     return response
   }catch{return await cache.match(u.pathname)||Response.error()}
 })())
})
