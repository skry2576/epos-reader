import {randomBytes, randomInt} from 'node:crypto'
import {readFileSync,writeFileSync,renameSync,mkdirSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const home=fileURLToPath(new URL('../var/',import.meta.url))
const handoff=process.argv[2]
const save=(dest,value)=>{
  writeFileSync(dest+'.tmp',JSON.stringify(value),{mode:0o600})
  renameSync(dest+'.tmp',dest)
}

try {
  mkdirSync(home,{recursive:true})
  const {createApp}=await import('./main.mjs')
  const accessToken=randomBytes(32).toString('hex')
  const server=await createApp({accessToken})
  // Keep one stable WebView origin, including after updates. Never fall back to
  // another origin when the saved one is busy, since IndexedDB belongs to it.
  const record=home+'origin.json'
  const saved=existsSync(record)?JSON.parse(readFileSync(record,'utf8')).port:0
  const bind=port=>new Promise((resolve,reject)=>{
    const fail=err=>{server.off('listening',ready);reject(err)}
    const ready=()=>{server.off('error',fail);resolve()}
    server.once('error',fail).once('listening',ready)
    server.listen({port,host:'127.0.0.1',exclusive:true})
  })
  for(let i=0;i<10;i++){
    try{
      await bind(saved||randomInt(16000,30000))
      break
    }catch(error){
      if(error.code!=='EADDRINUSE'||i===9)throw error
      if(saved)await new Promise(r=>setTimeout(r,500))
    }
  }
  const {port}=server.address()
  if(!saved)save(record,{port})
  save(handoff,{port,token:accessToken})
} catch(error) {
  save(handoff,{error:String(error.code||error.name),reason:String(error.stack||error).slice(0,1600)})
  // Keep Node alive so that the native activity can explain startup failures.
  setInterval(()=>{},3600000)
}
