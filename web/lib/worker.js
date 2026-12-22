export function decoder(){
 const worker=new Worker(new URL('./decoder.js',import.meta.url),{type:'module'})
 let cancel
 const close=()=>{cancel?.();worker.terminate()}
 function run(message,signal){
   signal?.throwIfAborted()
   return new Promise((resolve,reject)=>{
     const cleanup=()=>{
       signal?.removeEventListener('abort',stop)
       clearTimeout(timer);cancel=null
       worker.onmessage=worker.onerror=null
     }
     const stop=cancel=()=>{cleanup();worker.terminate();reject(Error('Чтение файла прервано.'))}
     const timer=setTimeout(stop,22000)
     signal?.addEventListener('abort',stop,{once:true})
     worker.onmessage=({data})=>{cleanup();if(data.error)reject(Error(data.error));else resolve(data.result)}
     worker.onerror=e=>{e.preventDefault();cleanup();reject(Error('Не удалось загрузить модуль чтения.'))}
     try{worker.postMessage(message)}catch(error){cleanup();reject(error)}
   })
 }
 return {run,close}
}
