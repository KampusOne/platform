// Store only user-selected UTF-16 ranges. No marker characters are put in the
// editable string. Native selection and paste offsets use the same units.
export type ChosenTag = { start:number; end:number; token:string };

export function adjustTags(previous:string, next:string, tags:readonly ChosenTag[]):ChosenTag[] {
  if (!tags.length || !next) return [];
  let left = 0;
  while (left < previous.length && previous[left] === next[left]) left++;
  let right = 0;
  while (right < Math.min(previous.length,next.length)-left &&
    previous[previous.length-1-right] === next[next.length-1-right]) right++;
  const delta = next.length - previous.length;
  const result:ChosenTag[] = [];
  for (const item of tags) {
    if (item.start < previous.length-right && item.end > left) continue;
    const start = item.start >= previous.length-right ? item.start + delta : item.start;
    const end = start + item.token.length;
    if (next.slice(start,end) !== item.token || (start && !/\s/.test(next[start-1]!)) ||
      /^(?:\w|\.\w)/.test(next.slice(end))) continue;
    result.push({start,end,token:item.token});
  }
  return result;
}

export function selectTag(previous:string, next:string, tags:readonly ChosenTag[], cursor:number, username:string) {
  const start = previous.lastIndexOf("@", cursor-1);
  const token = "@" + username;
  const end = start + token.length;
  if (start < 0 || next.slice(start,end) !== token) return [...tags];
  const retained = adjustTags(previous,next,tags).filter(t => t.end <= start || t.start >= end);
  return [...retained,{start,end,token}].sort((a,b)=>a.start-b.start);
}

export function mentionSpans(value:string, tags:readonly ChosenTag[]) {
  const parts: {text:string; bold:boolean}[] = [];
  let cursor=0;
  for (const tag of tags) {
    if (tag.start < cursor || value.slice(tag.start,tag.end) !== tag.token) continue;
    if (cursor < tag.start) parts.push({text:value.slice(cursor,tag.start),bold:false});
    parts.push({text:tag.token,bold:true});
    cursor=tag.end;
  }
  if (cursor < value.length) parts.push({text:value.slice(cursor),bold:false});
  return parts;
}
