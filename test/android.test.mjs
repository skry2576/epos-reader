import test from 'node:test'
import assert from 'node:assert/strict'
import {createApp} from '../server/main.mjs'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('Android requires a private token and restores one device profile after restart',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'epos-device-'))
  const dbPath=join(temp,'reader.sqlite')
  t.after(()=>rm(temp,{recursive:true,force:true}))
  async function start(){
    const accessToken=randomBytes(32).toString('hex')
    const server=await createApp({accessToken,dbPath})
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const root='http://127.0.0.1:'+server.address().port
    const cookie='epos_mobile='+accessToken
    return {cookie,root,
      api:(path,body)=>fetch(root+'/api/'+path,{headers:{Cookie:cookie,'Content-Type':'application/json'},
        method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),
      stop:()=>new Promise(resolve=>server.close(resolve))}
  }
  const first=await start()
  try{
    for(const route of ['/','/api/state','/api/sources','/app.js','/api/torrent']){
      assert.equal((await fetch(first.root+route)).status,403)
      assert.equal((await fetch(first.root+route,{headers:{Cookie:'x'+first.cookie}})).status,403)
    }
    const initial=await first.api('state')
    assert.equal(initial.headers.get('set-cookie'),null)
    assert.deepEqual((await initial.json()).library,[])
    const stored=await first.api('library',{id:'test',title:'Проверка',author:'Автор',language:'ru',source:'file'})
    assert.equal(stored.status,200)
  }finally{await first.stop()}
  const second=await start()
  try{
    assert.equal((await fetch(second.root+'/api/state',{headers:{Cookie:first.cookie}})).status,403)
    const data=await (await second.api('state')).json()
    assert.equal(data.library[0].title,'Проверка')
    assert.equal(data.library.length,1)
    assert.equal(data.settings.language,'ru')
  }finally{await second.stop()}
})
