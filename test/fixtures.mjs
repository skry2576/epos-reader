import {deflateRawSync,crc32} from 'node:zlib'
export function packed(files){
 const body=[],dir=[]
 let position=0
 for(const [path,value] of Object.entries(files)){
   const name=Buffer.from(path),data=Buffer.from(value),compressed=deflateRawSync(data)
   const local=Buffer.alloc(30)
   local.writeUInt32LE(0x04034b50)
   local.writeUInt16LE(20,4);local.writeUInt16LE(2048,6);local.writeUInt16LE(8,8)
   local.writeUInt32LE(crc32(data),14);local.writeUInt32LE(compressed.length,18)
   local.writeUInt32LE(data.length,22);local.writeUInt16LE(name.length,26)
   const record=Buffer.alloc(46)
   record.writeUInt32LE(0x02014b50);local.copy(record,6,4);record.writeUInt32LE(position,42)
   body.push(local,name,compressed);dir.push(record,name)
   position+=local.length+name.length+compressed.length
 }
 const end=Buffer.alloc(22)
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(dir.length/2,8);end.writeUInt16LE(dir.length/2,10)
 end.writeUInt32LE(Buffer.concat(dir).length,12);end.writeUInt32LE(position,16)
 return Buffer.concat([...body,...dir,end])
}
export const word=packed({'word/document.xml':`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
 <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Письмо</w:t></w:r></w:p>
 <w:p><w:r><w:t>Тёплый </w:t></w:r><w:r><w:t>вечер.</w:t></w:r></w:p>
 </w:body></w:document>`,'docProps/core.xml':'<metadata><title>Путевые заметки</title><creator>Автор</creator></metadata>'})
export const odt=packed({'META-INF/manifest.xml':'<manifest/>','content.xml':`<doc xmlns:t="urn:text"><body><t:h>Звёзды</t:h><t:p>Смотри <t:span>на небо.</t:span></t:p></body></doc>`})
export const fb2=`<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><author><first-name>Анна</first-name><last-name>Иванова</last-name></author><book-title>Утро на берегу</book-title><lang>ru</lang></title-info></description>
<body><section><title><p>Глава первая</p></title><p>Мы вышли к морю, когда над водой поднялось солнце.</p></section><section><title><p>Глава вторая</p></title><p>Ветер принёс с берега запах сосен.</p></section></body></FictionBook>`
export const bundle=packed({'Оглавление.txt':'Список','Книги/На берегу.fb2':fb2,'book.docx':word,'cover.jpg':'x','readme.txt':'x'})
