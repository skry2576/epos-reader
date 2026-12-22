// KOReader sidecars contain data encoded as Lua table literals. This accepts
// only the literal subset. It never executes Lua, imports or function calls.
export function readSidecar(input){
 const source=input.replace(/^\uFEFF/,'')
 let i=0,nodes=0
 const bad=()=>{throw Error('Не удалось прочитать данные KOReader. Выберите metadata.epub.lua или экспорт JSON.')}
 function skip(){
   while(i<source.length){
     if(/\s/.test(source[i]))i++
     else if(source.startsWith('--',i)){
       const end=source.indexOf('\n',i)
       i=end<0?source.length:end+1
     }else break
   }
 }
 function quoted(){
   const q=source[i++]
   let out=''
   while(i<source.length){
     const c=source[i++]
     if(c===q)return out
     if(c!=='\\'){out+=c;continue}
     if(/\d/.test(source[i])){
       const a=source.slice(i,i+3).match(/^\d{1,3}/)[0]
       out+=String.fromCharCode(Number(a));i+=a.length
     }else{
       const escape=source[i++]
       out+=({n:'\n',r:'\r',t:'\t'})[escape]??escape
     }
   }
   bad()
 }
 const name=/[a-zA-Z_][a-zA-Z_0-9]*/y,number=/-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?/y
 function take(pattern){
   pattern.lastIndex=i
   const result=pattern.exec(source)
   if(result)i=pattern.lastIndex
   return result?.[0]
 }
 function value(depth){
   skip()
   if(depth>40||++nodes>220000)bad()
   if(source[i]==='"'||source[i]==="'")return quoted()
   if(source[i]==='{'){
     i++;skip()
     const table=Object.create(null)
     let index=1
     while(i<source.length&&source[i]!=='}'){
       let key
       if(source[i]==='['){
         i++;key=value(depth+1);skip()
         if(!['string','number'].includes(typeof key)||source[i++]!==']')bad()
         skip()
         if(source[i++]!=='=')bad()
       }else{
         const save=i,word=take(name)
         skip()
         if(word&&source[i]==='='){key=word;i++}
         else{i=save;key=index++}
       }
       table[key]=value(depth+1)
       skip()
       if(source[i]===','||source[i]===';'){i++;skip()}
       else if(source[i]!=='}')bad()
     }
     if(source[i++]!=='}')bad()
     return table
   }
   const n=take(number)
   if(n!=null)return Number(n)
   const word=take(name)
   if(word==='true'||word==='false')return word==='true'
   if(word==='nil')return null
   bad()
 }
 skip()
 if(take(name)!=='return')bad()
 const parsed=value(0)
 skip()
 if(source[i]===';'){i++;skip()}
 if(i!==source.length||!parsed||typeof parsed!=='object')bad()
 if(!parsed.doc_props&&!parsed.stats&&!parsed.doc_path&&!parsed.annotations&&parsed.percent_finished==null)bad()
 return parsed
}
