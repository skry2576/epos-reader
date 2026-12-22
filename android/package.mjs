import {vendor} from '../server/vendor.mjs'
import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {zipSync} from 'fflate'

const root=fileURLToPath(new URL('../',import.meta.url))
const source=(...path)=>join(root,...path)
const moduleRoot=source('node_modules')
const android=source('android')

export async function runtime(target, mobile) {
  const lock=JSON.parse(await readFile(source('package-lock.json'),'utf8')).packages
  const entries={}
  const rewrite=(name,from,to)=>{
    const data=entries[name].toString()
    if(!data.includes(from))throw new Error('Missing '+from+' in '+name)
    entries[name]=Buffer.from(data.replace(from,to))
  }
  const add=async(name,path)=>{entries[name]=await readFile(path)}
  async function tree(where,base,select=()=>true){
    for(const ent of await readdir(where,{withFileTypes:true})){
      if(!select(ent.name))continue
      const sub=base+'/'+ent.name, path=join(where,ent.name)
      if(ent.isDirectory())await tree(path,sub,select)
      else if(ent.isFile())await add(sub,path)
    }
  }

  await tree(source('web'),'web')
  await tree(source('server'),'server',name=>name.endsWith('.mjs'))
  await add('server/forum-snapshot.json.gz',source('server','forum-snapshot.json.gz'))
  entries['package.json']=Buffer.from('{"type":"module","private":true}')
  await add('server/android.mjs',join(android,'entry.mjs'))
  await add('server/vendor.mjs',join(android,'vendor.mjs'))
  await add('server/sqlite.mjs',join(android,'sqlite.mjs'))
  await add('server/sql-wasm.cjs',join(moduleRoot,'sql.js','dist','sql-wasm.js'))
  await add('server/sql-wasm.wasm',join(moduleRoot,'sql.js','dist','sql-wasm.wasm'))
  rewrite('server/state.mjs',"'node:sqlite'","'./sqlite.mjs'")
  // Use the full screen even on tablets, foldables and in landscape mode.
  rewrite('web/base.css','@media (max-width:560px),(pointer:coarse) and (max-height:520px)','@media all')
  entries['web/base.css']=Buffer.concat([entries['web/base.css'],Buffer.from('\n.device{height:100%;width:100%}body{background:var(--paper)}\n')])
  const seen=new Set()
  async function dependency(name,bundled=false){
    if(seen.has(name))return
    seen.add(name)
    const key='node_modules/'+name
    const info=lock[key]
    if(!info)throw new Error('Dependency not pinned '+name)
    const folder=join(moduleRoot,name)
    if(!bundled){
      await tree(folder,key,n=>!['test','tests','examples','bench','.github','docs','node_modules'].includes(n)
        &&!n.endsWith('.map')&&!n.endsWith('.d.ts'))
    } else {
      for(const license of (await readdir(folder)).filter(x=>/^(license|copying|notice)/i.test(x))){
        await add('licenses/'+name+'/'+license,join(folder,license))
      }
    }
    for(const next of Object.keys(info.dependencies||{}))await dependency(next,bundled)
  }
  for(const name of ['@xmldom/xmldom','bencode','bittorrent-protocol','ipaddr.js','ut_metadata'])await dependency(name)
  for(const name of ['@lingo-reader/mobi-parser','pdfjs-dist','djvujs-dist','sql.js'])await dependency(name,true)
  await add('licenses/node/LICENSE',join(mobile,'LICENSE'))
  for(const name of ['library-sql.mjs','mobi.mjs','djvu.mjs','pdf.min.mjs','pdf.worker.min.mjs']){
    entries['vendor/'+name]=await vendor('/vendor/'+name)
  }
  if(Object.keys(entries).some(x=>x.startsWith('var/')||x.endsWith('.env')||x.includes('\\')||x.includes('..')))
    throw Error('Unexpected private file in runtime')
  await mkdir(target,{recursive:true})
  const bytes=zipSync(entries,{level:6})
  await writeFile(join(target,'runtime.zip'),bytes)
  console.log('Local runtime:',Object.keys(entries).length,'files,',bytes.length,'bytes')
}
