import {existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs'

// Some nodejs-mobile builds have no built-in node:sqlite. Only small metadata
// rows live here. The book files themselves stay in WebView's IndexedDB.
async function driver(){
  const builtin=process.getBuiltinModule('node:sqlite')
  if(builtin?.DatabaseSync)return builtin.DatabaseSync
  const {default:init}=await import('./sql-wasm.cjs')
  const sqlite=await init({wasmBinary:readFileSync(new URL('./sql-wasm.wasm',import.meta.url))})
  return class MobileSQLite {
    constructor(path){
      this.path=path
      this.db=new sqlite.Database(existsSync(path)?readFileSync(path):undefined)
      this.dirty=false
    }
    prepare(query){
      // sql.js reopens its connection on export. Keep SQL, not statement handles.
      const execute=(rows,params)=>{
        const statement=this.db.prepare(query)
        const out=[]
        try {
          statement.bind(params)
          while(statement.step())if(rows)out.push(statement.getAsObject())
          if(!/^\s*SELECT\b/i.test(query))this.dirty=true
          return out
        }finally{statement.free()}
      }
      return {
        get:(...args)=>execute(true,args)[0],
        all:(...args)=>execute(true,args),
        run:(...args)=>execute(false,args)
      }
    }
    exec(sql){
      if(/^\s*ROLLBACK\b/i.test(sql)){
        if(this.failedCommit){
          this.db.close()
          this.db=new sqlite.Database(existsSync(this.path)?readFileSync(this.path):undefined)
          this.db.run('PRAGMA foreign_keys=ON')
          this.failedCommit=false
        }else this.db.run(sql)
        this.dirty=false
        return
      }
      this.db.run(sql)
      if(/\b(CREATE|ALTER|UPDATE|INSERT|DELETE)\b/i.test(sql))this.dirty=true
      if(this.dirty&&/^\s*COMMIT\b/i.test(sql)){
        this.failedCommit=true
        const bytes=this.db.export()
        this.db.run('PRAGMA foreign_keys=ON')
        writeFileSync(this.path+'.tmp',bytes,{mode:0o600,flush:true})
        renameSync(this.path+'.tmp',this.path)
        this.failedCommit=false
        this.dirty=false
      }
    }
    close(){this.db.close()}
  }
}
export const DatabaseSync=await driver()
