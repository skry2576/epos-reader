import {norm} from './ui.js'

// Keep original titles for display and network requests. Compare words instead
// of arbitrary substrings, including initialisms written with a dot per letter.
export const searchKey=value=>norm(String(value||'').replace(/(?:\p{L}\s*\.\s*){3,}\p{L}(?!\p{L})\.?/gu,part=>part.replace(/[.\s]/gu,'')+' '))
 .replace(/(?:^| )((?:[a-zа-я] ){3,}[a-zа-я])(?= |$)/g,(_,part)=>' '+part.replaceAll(' ','')).trim()
 .replace(/(\p{L})(\d)/gu,'$1 $2').replace(/(\d)(\p{L})/gu,'$1 $2')
const chars=Object.fromEntries([...'абвгдежзийклмнопрстуфхцчшщъыьэюя'].map((c,i)=>
 [c,'a b v g d e zh z i y k l m n o p r s t u f kh ts ch sh shch - y - e yu ya'.split(' ')[i]]))
export const roman=word=>word.replace(/[а-я]/g,c=>chars[c]).replaceAll('-','').replace(/kh/g,'h')
 .replace(/shch/g,'sch').replace(/(?:ij|iy|yj|yy)$/,'iy')
const keys='qwertyuiop[]asdfghjkl;\u0027zxcvbnm,.'
const ru='йцукенгшщзхъфывапролджэячсмитьбю'
export function switched(value){
 if(!/^[a-z0-9 .,;\[\]'\-]+$/i.test(value)||!/[a-z]{3}/i.test(value))return ''
 return value.toLowerCase().replace(/[a-z\[\];',.]/g,c=>ru[keys.indexOf(c)])
}

export function cleanSearch(raw){
 let term=String(raw||'').normalize('NFKC').replace(/\s+/g,' ').trim()
 const shorter=term.replace(/^(?:(?:пожалуйста|покажи|найди(?:те)?|мне|хочу|почитать|прочитать|читать|скачать|бесплатно|ищу|посоветуй|подбери|книги|книгу|книжку|книжки|серия книг|цикл книг|серию|серия|цикл|книга(?= про )|по серии|из серии|про|все книги|автор)\s+)+/iu,'')
   .replace(/(?:\s+(?:скачать|читать|онлайн|бесплатно|книгу|на русском|fb2|epub|pdf))+$/iu,'').trim()
 if(shorter.length>=2&&shorter.length<term.length)term=shorter
 if(/^\p{L}+\d{2,}$/u.test(term))term=term.replace(/(\p{L})(\d)/u,'$1 $2')
 return term
}
export const meaningful=q=>{
 const words=searchKey(q).split(' ').filter(Boolean)
 const important=words.filter(w=>!/^(?:в|на|по|из|о|об|от|за|и|с|к|а|у|для|про|the|and|of|a|in)$/i.test(w))
 return important.length?important:words
}

// Bounded Damerau distance for one changed, missing, added or swapped letter.
// Never fuzzy-match a number, including the year in a numbered series.
export function oneEdit(a,b){
 if(a===b||Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>1||/\d/.test(a+b))return false
 if(a.length>b.length)return oneEdit(b,a)
 let i=0
 while(i<a.length&&a[i]===b[i])i++
 if(a.length!==b.length)return a.slice(i)===b.slice(i+1)
 return a.slice(i+1)===b.slice(i+1)||a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2)
}
export const rootWord=w=>{
 if(!/^[а-я]{5,}$/.test(w))return w
 const stem=w.replace(/(?:иями|ями|ами|ого|ему|ому|его|ыми|ими|иям|иях|ах|ях|ей|ов|ев|ям|ам|ом|ем|ой|ую|ых|их|ый|ые|ая|ое|юю|ий|яя|а|у|ы|и|е|я|ю|о)$/u,'')
 return stem.length>=4?stem:w
}

export function wordScore(a,b){
 if(a===b)return 10
 if(!a||!b||/\d/.test(a+b))return 0
 if(a.length>=3&&b.startsWith(a))return 8
 if(Math.min(a.length,b.length)<4)return 0
 if(rootWord(a)===rootWord(b))return 9
 if(/[a-z]/.test(a)!==/[a-z]/.test(b)){
   const x=roman(a),y=roman(b)
   if(x===y)return 9
   if(x.length>=4&&y.startsWith(x))return 7
   if(x.length>=5&&oneEdit(x,y))return 6
 }
 return oneEdit(a,b)?6:0
}
export function coverage(terms,words){
 if(!terms.length||!words.length)return 0
 let sum=0,edits=0
 for(const term of terms){
   let best=0
   for(const word of words){
     best=Math.max(best,wordScore(term,word))
     if(best===10)break
   }
   if(!best||best===6&&++edits>1)return 0
   sum+=best
 }
 return sum/terms.length
}
export const resembles=(query,value)=>coverage(meaningful(query),searchKey(value).split(' '))>0
