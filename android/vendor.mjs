import {readFile} from 'node:fs/promises'
export async function vendor(path){
  if(!['/vendor/library-sql.mjs','/vendor/mobi.mjs','/vendor/djvu.mjs','/vendor/pdf.min.mjs','/vendor/pdf.worker.min.mjs'].includes(path))return
  return readFile(new URL('..'+path,import.meta.url))
}
