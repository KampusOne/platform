import { unzipSync, strFromU8 } from "fflate";

// Text cells only. Ignore embedded objects, macros, formulas and external links.
// Preserve empty cells, including missing XLSX column addresses.
function text(xml:string){
 return xml.replace(/<[^>]*>/g,"").replace(/&(?:amp|lt|gt|quot|apos);/g,k=>({"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'"}[k]??"")).replace(/[\r\n\t]+/g," ").trim();
}
function cellIndex(ref:string){
 let n=0;
 for(const c of ref)n=n*26+c.charCodeAt(0)-64;
 return n-1;
}
export function officeTables(bytes:Uint8Array,kind:string) {
 const fail=()=>{throw Error("Export the table as CSV or use a smaller, unlocked document.")};
 if(bytes.length>12*1024*1024)fail();
 if(kind==="csv"||kind==="tsv"){
   if(bytes.length>1500000)fail();
   return [strFromU8(bytes).replace(/^\uFEFF/,"").split(/\r?\n/).map(line=>{
     if(line.includes("\t"))return line;
     const row:string[]=[];let q=false,field="";
     for(const c of line){if(c==='"')q=!q;else if(!q&&(c===","||c===";")){row.push(field);field=""}else field+=c}
     if(q)fail();return [...row,field].join("\t");
   }).join("\n")];
 }
 let budget=12*1024*1024;
 const files=unzipSync(bytes,{filter:entry=>{
   if(!/^(word\/document\.xml|xl\/(sharedStrings|worksheets\/sheet\d{1,4})\.xml)$/.test(entry.name))return false;
   budget-=entry.originalSize;if(budget<0)fail();return true;
 }});
 const xml=(name:string)=>{const source=strFromU8(files[name]??new Uint8Array());if(/<!DOCTYPE|<!ENTITY/i.test(source))fail();return source};
 const tables:string[]=[];
 if(kind==="docx"){
   const source=xml("word/document.xml");
   for(const t of source.matchAll(/<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>/g)){
    const rows:string[]=[];
    for(const r of t[1]!.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)){
      const row:string[]=[];
      for(const c of r[1]!.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)){
       row.push(text(c[1]!.replace(/<\/w:p>/g," ")));
       const span=Number(/<w:gridSpan\s+w:val="(\d+)"/.exec(c[1]!)?.[1]??1);
       if(span>128)fail();for(let n=1;n<span;n++)row.push("");
      }
      rows.push(row.join("\t"));
    }
    tables.push(rows.join("\n"));
   }
   if(!tables.length)tables.push([...source.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map(m=>text(m[1]!)).join("\n"));
 } else {
   const strings=[...xml("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m=>text(m[1]!));
   for(const name of Object.keys(files).filter(n=>n.includes("/worksheets/"))){
    const rows:string[][]=[];let width=0;
    for(const r of xml(name).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)){
      const row:string[]=[];
      for(const cell of r[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
        const attrs=cell[1]!,ref=/\br="([A-Z]+)\d+"/.exec(attrs)?.[1],body=cell[2]??"";
        const index=ref?cellIndex(ref):row.length;
        if(index>500||rows.length>4000)fail();
        const v=text(/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1]??"");
        row[index]=/\bt="s"/.test(attrs)&&v?(strings[Number(v)]??""):/\bt="inlineStr"/.test(attrs)?text(body):v;
      }
      width=Math.max(width,row.length);if(row.length)rows.push(row);
    }
    tables.push(rows.map(row=>{row.length=width;return row.join("\t")}).join("\n"));
   }
 }
 if(!tables.length)fail();return tables;
}
