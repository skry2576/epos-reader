import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {build} from 'esbuild-wasm'

const modules=fileURLToPath(new URL('../node_modules/', import.meta.url))
const entries=new Map([
 ['/vendor/mobi.mjs','@lingo-reader/mobi-parser/dist/index.browser.mjs'],
 ['/vendor/djvu.mjs','djvujs-dist/library/src/DjVuDocument.js']
])
const cache=new Map()
export async function vendor(path){
 if(path==='/vendor/library-sql.mjs'){
   const module=await readFile(resolve(modules,'sql.js/dist/sql-asm-memory-growth.js'))
   // The UMD wrapper assigns to module while it initializes. Keep that
   // binding local when loading the file as a strict ES worker module.
   return Buffer.concat([Buffer.from('var module;\n'),module,Buffer.from('\nexport default initSqlJs;\n')])
 }
 if(['/vendor/pdf.min.mjs','/vendor/pdf.worker.min.mjs'].includes(path)){
   return readFile(resolve(modules,'pdfjs-dist/legacy/build',path.slice(8)))
 }
 if(!entries.has(path))return
 if(!cache.has(path)){
   const job=build({entryPoints:[resolve(modules,entries.get(path))],platform:'browser',format:'esm',
     target:'es2022',bundle:true,minify:true,write:false,legalComments:'eof',logLevel:'silent'})
     .then(result=>result.outputFiles[0].contents)
     .catch(err=>{cache.delete(path);throw err})
   cache.set(path,job)
 }
 return cache.get(path)
}
