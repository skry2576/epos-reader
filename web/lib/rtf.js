// Extract plain text, ignoring embedded objects, destinations, field commands and formatting.
const hidden=new Set('fonttbl colortbl stylesheet listtable listoverridetable pict nonshppict shppict object objdata datastore themedata colorschememapping xmlnstbl info header footer headerl headerr headerf footerl footerr footerf annotation fldinst generator mmathPr filetbl shapes shp shprslt'.toLowerCase().split(' '))
const characters={par:'\n',line:'\n',page:'\n',row:'\n',sect:'\n',cell:' ',tab:' ',emdash:'—',endash:'–',lquote:'‘',rquote:'’',ldblquote:'“',rdblquote:'”',bullet:'•',enspace:' ',emspace:' '}
const error=()=>{throw Error('Не удалось прочитать RTF. Проверьте целостность файла.')}
export function rtfText(bytes){
 if(bytes.length>32*1024*1024)error()
 const raw=new TextDecoder('latin1').decode(bytes)
 if(!/^\{\\rtf\d/.test(raw))error()
 const cp=raw.slice(0,2000).match(/\\ansicpg(\d+)/i)?.[1]||'1251'
 const decoder=new TextDecoder(/^125[0-8]$/.test(cp)?'windows-'+cp:'windows-1251')
 const codes=Array.from({length:256},(_,n)=>decoder.decode(Uint8Array.of(n)))
 const stack=[],ctrl=/([a-zA-Z]{1,50})(-?\d{1,10})? ?/y
 let out='',uc=1,skipped=0,ignore=false
 function put(s){
   if(ignore)return
   if(skipped){skipped--;return}
   out+=s
   if(out.length>4200000)throw Error('Слишком большая книга.')
 }
 for(let i=0;i<raw.length;){
   const c=raw[i++]
   if(c==='{'){
     if(stack.length>256)error()
     stack.push({uc,ignore})
   }else if(c==='}'){
     if(!stack.length)error()
     ;({uc,ignore}=stack.pop())
     skipped=0
   }else if(c==='\\'){
     const symbol=raw[i]
     if(symbol==="'"){
       const hex=raw.slice(i+1,i+3)
       if(!/^[\da-f]{2}$/i.test(hex))error()
       put(codes[parseInt(hex,16)]);i+=3
       continue
     }
     ctrl.lastIndex=i
     const m=ctrl.exec(raw)
     if(!m){
       if(symbol==='*')ignore=true
       if(['{','}','\\'].includes(symbol))put(symbol)
       if(symbol==='~')put(' ')
       if(symbol==='_')put('-')
       i++;continue
     }
     i=ctrl.lastIndex
     const key=m[1].toLowerCase(),num=Number(m[2])
     if(hidden.has(key))ignore=true
     if(key==='bin'){
       if(!(num>=0&&num<=raw.length-i))error()
       i+=num
     }else if(key==='uc'&&num>=0&&num<=32)uc=num
     else if(key==='u'&&Number.isInteger(num)&&!ignore){
       skipped=0;put(String.fromCharCode(num&65535));skipped=uc
     }else if(Object.hasOwn(characters,key))put(characters[key])
   }else if(c!=='\n'&&c!=='\r'&&stack.length&&!ignore)put(codes[bytes[i-1]])
 }
 if(stack.length)error()
 return out
}
