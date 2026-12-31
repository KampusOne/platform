type Row={course_code:string;title:string;units:number|string|null;grade:string|null};
type Period={semester?:number|null;session?:string|null;level?:number|null};
type Page={courses:Row[];terms?:Period[]};
export function mergeResults(pages:Page[]){
  if(!pages.length||pages.length>5)throw Error("Choose one to five sources.");
  const rows=new Map<string,Row>(), conflicts=new Set<string>();
  const period:Period={};
  for(const page of pages){
    if((page.terms?.length??0)>1)throw Error("A document covers several semesters. Open it separately to select a semester.");
    const term=page.terms?.[0];
    for(const key of ["semester","session","level"] as const){
      const field=term?.[key];
      if(!field)continue;
      if(period[key]&&period[key]!==field)throw Error("These pages belong to different semesters or levels. Add each semester separately.");
      Object.assign(period,{[key]:field});
    }
    if(!page.courses.length) throw Error("A page had no readable courses. Check the course codes and try again.");
    const seen=new Set<string>();
    for(const item of page.courses){
      const code=item.course_code.trim().toUpperCase().replace(/[ _-]+/g,"");
      if(!code||seen.has(code))throw Error("Check the course code or repeated attempt for "+(code||"this row")+".");
      seen.add(code);
      const row=rows.get(code)??{...item,units:null,grade:null};
      if(!row.title||row.title===row.course_code)row.title=item.title;
      for(const key of ["grade","units"] as const){
        const value=item[key];
        if(value==null||value==="")continue;
        if(row[key]!=null&&String(row[key])!==String(value))conflicts.add(code+" "+key);
        else Object.assign(row,{[key]:value});
      }
      rows.set(code,row);
    }
  }
  if(conflicts.size)throw Error("Pages disagree on "+[...conflicts].join(", ")+". Remove or correct a source and try again.");
  if(rows.size>40)throw Error("Choose one semester of up to 40 courses.");
  const courses=[...rows.values()];
  const missing=courses.filter(c=>!c.grade||!c.units).map(c=>c.course_code);
  return {courses,note:missing.length?"Check missing grades or units for "+missing.join(", ")+".":"Matched by course code. Confirm your grades and units."};
}
