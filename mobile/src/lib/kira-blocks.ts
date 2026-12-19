export type BarChart = { title:string; items: { label:string; value:number }[] };
export function parseBarChart(source:string): BarChart | undefined {
  if (source.length > 4096) return;
  try {
    const data=JSON.parse(source);
    if (typeof data?.title!=="string" || !data.title.trim() || data.title.length>96 ||
        !Array.isArray(data.items) || !data.items.length || data.items.length>12 ||
        data.items.some((p:unknown)=>{
          if (!p || typeof p!=="object" || !("label" in p) || !("value" in p)) return true;
          return typeof p.label!=="string" || !p.label.trim() || p.label.length>64 ||
            typeof p.value!=="number" || !Number.isFinite(p.value) || p.value<0;
        })) return;
    return data as BarChart;
  } catch { return; }
}

const cells=(line:string)=>line.trim().replace(/\u0000/g,"").replace(/\\\|/g,"\0")
  .replace(/^\||\|$/g,"").split("|").map(v=>v.trim().replace(/\0/g,"|"));
export function tableAt(lines:string[],index:number) {
  const next=lines[index+1];
  if (!next?.includes("|") || !next.includes("-") || !lines[index]?.includes("|")) return;
  const header=cells(lines[index]!);
  const separators=cells(next);
  if(header.length<2 || header.length>12 || separators.length!==header.length ||
      !separators.every(cell=>/^:?-{2,}:?$/.test(cell))) return;
  const rows=[header];
  for(let j=index+2;j<lines.length&&rows.length<=100;j++) {
    if(!lines[j]?.includes("|"))break;
    const row=cells(lines[j]!);
    if(row.length!==header.length)break;
    rows.push(row);
  }
  return {rows,end:index+rows.length};
}

// Consume math and literal code before markdown so subscript underscores
// and multiplication symbols are not mistaken for emphasis.
export function inlineRuns(line:string) {
  const pattern=/(\x60[^\x60\n]+\x60|\$\$[^$\n]+\$\$|\$[^$\n]+\$|\\\(.*?\\\)|\\\[.*?\\\]|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*\s](?:[^*]*?[^*\s])?\*|\b_{1,3}[^_\s](?:[^_]*?[^_\s])?_{1,3}(?!\w))/g;
  return line.split(pattern).filter(Boolean);
}
