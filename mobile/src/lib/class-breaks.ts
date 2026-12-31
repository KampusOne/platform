export type ClassBreak={title:string;start:string;finish:string};
export const breakKey=(owner:string)=>"calendar-local."+owner+".breaks";
export const validDay=(d:string)=>/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
export function calendarBreaks(events:readonly {title:string;starts_on:string;ends_on:string;category?:string}[]):ClassBreak[]{
  return events.filter(e=>e&&validDay(e.starts_on)&&validDay(e.ends_on)&&e.starts_on<=e.ends_on&&
    (e.category==="HOLIDAY"||(/\b(holidays?|vacations?|recess|break|christmas|new year(?:’s|'s)? day)\b/i.test(e.title)
      &&!/\b(resum\w*|reopen\w*|return from|end of|registration|exam(?:ination)?s?)\b/i.test(e.title))))
    .map(e=>({title:e.title,start:e.starts_on,finish:e.ends_on}));
}
export function breakAt(ranges:ClassBreak[],date:string){
 return ranges.find(r=>date>=r.start&&date<=r.finish);
}
export function withBreaks<T extends {timetable_entry_id?:string|null;class_starts_at?:string|null;time:string;holiday_ranges?:{start:string;finish:string}[]}>(alarm:T,ranges:ClassBreak[]):T{
 if(!alarm.timetable_entry_id||!ranges.length)return alarm;
 const previous=alarm.class_starts_at&&alarm.time>alarm.class_starts_at;
 const shift=(s:string)=>previous?new Date(Date.parse(s)-86400000).toISOString().slice(0,10):s;
 return {...alarm,holiday_ranges:[...alarm.holiday_ranges??[],...ranges.map(r=>({start:shift(r.start),finish:shift(r.finish)}))]};
}
