export type CourseStage={title:string;steps:string[]};
export function courseStages(text:string) {
  const stages:CourseStage[]=[];
  for(const row of text.split(/\r?\n/)){
    const match=row.replace(/\*\*/g,"").match(/^\s*(?:[-•#\d. ]+)?(TOPIC|STEP)\s*[|:]\s*(.+?)\s*$/i);
    if(!match){if(row.trim())return [];continue;}
    const name=match[2]!.trim();
    if(match[1]!.toUpperCase()==="TOPIC")stages.push({title:name,steps:[]});
    else if(stages.length)stages[stages.length-1]!.steps.push(name);
    else return [];
  }
  return stages.every(item=>item.steps.length)?stages:[];
}
