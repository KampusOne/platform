// Recompose the requested row of a ruled broadsheet on-device. The first pass
// contains only serials. The second contains only aligned headers and one mark.
import { decode } from "jpeg-js";
import { encode } from "fast-png";
import { toByteArray, fromByteArray } from "base64-js";

function peaks(hist: Uint32Array, threshold:number, horizontal=false) {
  const hits:number[]=[];
  for(let i=0;i<hist.length;i++){
    if(hist[i]!<threshold)continue;
    let j=i;while(j+1<hist.length&&hist[j+1]!>=threshold)j++;
    if(horizontal && j-i>=10)hits.push(j);else if(j-i<10)hits.push(Math.round((i+j)/2));
    i=j;
  }
  return hits;
}
export function ruledSheet(image:string) {
  if(image.length>4_000_000 || !image.startsWith("/9j/"))return;
  const {width:w,height:h,data}=decode(toByteArray(image),{useTArray:true,maxResolutionInMP:4.6,maxMemoryUsageInMB:90});
  const gray=new Uint8Array(w*h), row=new Uint32Array(h);
  for(let i=0;i<gray.length;i++){
    const v=(data[4*i]!+2*data[4*i+1]!+data[4*i+2]!)>>2;
    gray[i]=v;if(v<186)row[Math.floor(i/w)]!++;
  }
  const y=peaks(row,w*.54,true);
  if(y.length<3||y.length>115)return;
  const cols=new Uint32Array(w);
  for(let v=y[0]!;v<y.at(-1)!;v++)for(let u=0;u<w;u++)if(gray[v*w+u]!<188)cols[u]!++;
  const x=peaks(cols,(y.at(-1)!-y[0]!)* .76).filter(u=>u>6 && u<w-6);
  if(x.length<6||x.length>80)return;

  const top=y.findIndex((v,i)=>i<y.length-2 && y[i+1]!-v>Math.max(35,h*.08) &&
    y.slice(i+1).filter((k,j)=>y[i+j+2]! - k < (y[i+1]!-v)*.53).length>=1);
  if(top<0)return;
  // Locate repeated narrow columns. Keep trailing summaries separate.
  const widths=x.slice(1).map((c,i)=>c-x[i]!);
  let start=0,count=0;
  for(let i=1;i<widths.length;i++){
    let n=0;
    while(i+n<widths.length && Math.abs(widths[i+n]!-widths[i]!)<widths[i]!*.17)n++;
    if(n>count){start=i;count=n;}
  }
  if(count<3||count>40||widths[start]!<11)return;
  const inset=Math.max(1,Math.round(widths[start]!*.06));
  type Cell={left:number;right:number;top:number;bottom:number;rotate:boolean};
  const crop=(c:number,r:number,rotate=false):Cell=>{
    const left=x[c]!+inset,right=x[c+1]!-inset,up=y[r]!+inset,down=y[r+1]!-inset;
    let l=right,t=down,b=up,a=left;
    for(let j=up;j<down;j++)for(let k=left;k<right;k++)if(gray[j*w+k]!<149){
      l=Math.min(l,k);a=Math.max(a,k);t=Math.min(t,j);b=Math.max(b,j);
    }
    return a>=l && b>=t ? {left:Math.max(1,l-1),right:Math.min(w-1,a+2),top:Math.max(1,t-1),bottom:Math.min(h-1,b+2),rotate} : {left:0,right:0,top:0,bottom:0,rotate};
  };
  function strip(parts:Cell[][], width:number, pixels=30) {
    const line=55, height=line*parts.length, out=new Uint8Array(width*height).fill(255);
    for(const [i,cells] of parts.entries()){
      let offset=18;
      for(const c of cells){
        const dx=c.right-c.left, dy=c.bottom-c.top;
        if(dx<1||dy<1)continue;
        const factor=Math.min(5,pixels/(c.rotate?dx:dy),(width-offset-14)/(c.rotate?dy:dx));
        const cw=Math.round((c.rotate?dy:dx)*factor),ch=Math.round((c.rotate?dx:dy)*factor);
        for(let py=0;py<ch;py++)for(let px=0;px<cw;px++){
          const fx=Math.min(c.right-1,c.left+(c.rotate?py:px)/factor),u=Math.floor(fx),a=fx-u;
          const fy=Math.min(c.bottom-1,Math.max(c.top,c.rotate?c.bottom-1-px/factor:c.top+py/factor)),v=Math.floor(fy),b=fy-v;
          const value=(1-b)*((1-a)*gray[v*w+u]!+a*gray[v*w+u+1]!)+b*((1-a)*gray[(v+1)*w+u]!+a*gray[(v+1)*w+u+1]!);
          out[(i*line+12+py)*width+offset+px]=Math.max(0, Math.min(255,(value-65)*1.6));
        }
        offset+=cw+24;
      }
    }
    return fromByteArray(encode({width,height,data:out,channels:1,depth:8}));
  }
  const rows=y.slice(top+1,-1).map((_,i)=>i+top+1).filter(i=>y[i+1]!-y[i]!>7);
  if(rows.length>52||!rows.length)return;
  const serials=strip(rows.map(r=>[crop(0,r)]),190);
  const wide=new Set<number>();
  const select=(digits:string,requested:number,compact=false)=>{
    const ids=digits.trim().split(/\r?\n/).map(s=>s.replace(/[.\s]/g,""));
    if(ids.length!==rows.length || ids.some(s=>!/^\d{1,6}$/.test(s)) || new Set(ids.map(Number)).size!==rows.length)return;
    const r=rows[ids.map(Number).indexOf(requested)];if(!r)return;
    wide.clear();
    const pairs=Array.from({length:count},(_,i)=>{
      const grade=crop(start+i,r);
      if(grade.right-grade.left>1.75*(grade.bottom-grade.top))wide.add(i);
      return [crop(start+i,top,true),grade];
    });
    return strip(pairs,620,compact?27:36);
  };
  return {serials,select,count,wide};
}
export function pairedResults(lines:string, serial:number,count:number,alternate="",wide=new Set<number>()){
  const headers:string[]=["S/N"],marks:string[]=[String(serial)];
  const parse=(s:string)=>s.trim().toUpperCase().split(/\r?\n/).map(raw=>{
    const m=/^([A-Z]{2,8}[0-9]{2,4}[A-Z]?)\((\d{1,2}(?:\.\d+)?)\)(.{0,10})$/.exec(raw.replace(/\s/g,""));
    return m?{header:m[1]+" ("+m[2]+")",grade:/^(ABS|[A-F][+-]?)$/.test(m[3]!)?m[3]!:""}:null;
  });
  const primary=parse(lines),rescue=parse(alternate);
  for(const [i,entry] of primary.entries()){
    if(!entry)continue;
    const same=primary.length===count && rescue.length===count && rescue[i]?.header===entry.header;
    const grade=entry.grade||(same?rescue[i]!.grade:"");
    // Don't turn a multi-letter mark (e.g. Abs) into the single letter B.
    const unsafe=primary.length===count && wide.has(i) && grade.length===1;
    headers.push(entry.header);
    marks.push(unsafe?"":grade);
  }
  if(headers.length<3 || headers.length-1<count*.65)return null;
  return headers.join("\t")+"\n"+marks.join("\t");
}
