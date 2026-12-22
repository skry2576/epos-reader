// OCR of an illustrated cover can occupy multiple pages of stray glyphs.
// Keep those lines intact for exports, bookmarks and previous-page navigation.
export function prepareScan(chapters){
 const opening=chapters[0]
 const lines=opening?.paragraphs
 if(!lines||lines.length<20||opening.frontMatter)return chapters
 const noisy=line=>line.replace(/[^\p{L}]/gu,'').length<4
 if(lines.slice(0,20).filter(noisy).length<10)return chapters
 const prose=line=>line.length>=14&&
   (line.match(/\p{L}{2,}/gu)||[]).length>=3&&
   !/[\p{L}]\d|\d[\p{L}]|[|{}$]|[а-яё][’'][а-яё]/iu.test(line)
 for(let i=1;i<Math.min(240,lines.length-2);i++){
   if(!prose(lines[i])||!prose(lines[i+1])||!prose(lines[i+2]))continue
   return [{title:'Первые страницы скана',paragraphs:lines.slice(0,i),frontMatter:true},
     {...opening,paragraphs:lines.slice(i)},...chapters.slice(1)]
 }
 return chapters
}
