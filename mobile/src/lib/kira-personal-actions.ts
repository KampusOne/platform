import { campusAlarm, everydayClock, localClock, meridiemReply, studentZone, withMeridiem } from "../../../packages/contracts/src/reminder";
import { parseBarChart, tableAt } from "./kira-blocks";
import type { Book } from "./study-notebook";

type AlarmDraft = NonNullable<NonNullable<ReturnType<typeof campusAlarm>>["alarm"]>;
export type AlarmIntent = { kind: "clarify"; question: string; original: string } |
  { kind: "save"; alarm: AlarmDraft; timeZone: string };
const command = /\b(?:set|create|add|send|give) (?:me )?(?:an? |my )?(?:alarm|reminder)(?: for me)?\b|\bremind me\b|\b(?:set|put) (?:an? )?alarm for me\b/i;
const concerning = /\b(?:don't|don’t|do not|no|not|never|avoid|cancel|delete|if|imagine|pretend|example|quote|explain|asked|said|told|says|how|why|whether|and also|or)\b/i;
const timeOnly = /^(?:at |by |for )?(?:\d{1,2}(?::\d{2})?\s*(?:[ap]\.?\s*m\.?)?|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s+(?:[ap]\.?\s*m\.?|o['’]?clock))?|in \d{1,3} (?:minutes?|mins?|hours?|hrs?))(?:\s+(?:today|tomorrow))?$/i;
export function explicitAlarm(input: string, now = Date.now(), zone?: string, pending?: string): AlarmIntent | undefined {
  const raw = everydayClock(input).replace(/\b(?:by|for|after)\s+(?:in\s+)?(\d+)\s*(minutes?|mins?|hours?|hrs?)\b/i,"in $1 $2").replace(/(minutes?|mins?|hours?|hrs?)\s+(?:time|from now)\b/i,"$1");
  // "PM brooo" answers the question Kira just asked about the same alarm.
  const period = pending ? meridiemReply(raw) : undefined;
  const settled = period ? withMeridiem(pending!, period) : undefined;
  if (settled) return explicitAlarm(settled, now, zone);
  if (raw.length > 300 || /["“”\`]/.test(raw) || concerning.test(raw)) return;
  const value = raw.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
  const meridiem = pending && /^([ap])\.?\s*m\.?$/i.test(value)
    ? /\b(\d{1,2}(?::\d{2})?)\b/.exec(pending)?.[1] : undefined;
  const follow = pending && timeOnly.test(value) ? value : meridiem ? meridiem + " " + value : undefined;
  const source = follow ? pending! : value;
  const match = command.exec(source);
  if (!match) return;
  const prefix = source.slice(0, match.index).trim().replace(/[,;]+$/, "").trim();
  if (prefix && !/^(?:(?:hey|hi)(?:,? kira)?[,. ]*|kira[,. ]*|please|(?:kira[,. ]* )?(?:can|could|would) you(?: please)?|i(?:['’]m| am| will|'ll|’ll|mma) (?:going|go|heading) (?:to|for) [\w ’'-]{1,60})$/i.test(prefix)) return;
  const tz = studentZone(zone);
  // Past/ambiguous times remain questions. Do not infer an AM/PM choice for explicit one-shot alarms.
  const location = /\b(?:going|go|heading) (?:to|for) (?:the )?([\w][\w ’'-]{0,60})$/i.exec(prefix)?.[1]?.replace(/\s+(?:today|tomorrow)$/i, "");
  const suffix = source.slice(match.index + match[0].length).trim();
  const day = /\b(tomorrow|today)\b/i.exec(suffix)?.[1] ?? /\b(tomorrow|today)\b/i.exec(prefix)?.[1];
  const cleanedSuffix = suffix.replace(/\b(?:today|tomorrow)\b/gi, "").replace(/\s+/g, " ").trim().replace(/^[, ]+/, "").replace(/(?:^|\s)please$/i, "").trim();
  // Initial commands can state a label and a time. Follow-ups supply only the missing time.
  let candidate = follow
    ? (/\b(today|tomorrow)\b/i.test(follow) ? follow : follow + (day ? " " + day : ""))
    : cleanedSuffix + (day ? " " + day : "");
  if (follow) {
    const originalLabel = cleanedSuffix
      .replace(/(?:^| )(?:at |by )?\d{1,2}(?::\d{2})?(?:\s*[ap]\.?\s*m\.?)?(?= |$)/i," ")
      .trim().replace(/^(?:for|to|called|labelled|labeled)\s+/i,"");
    if (/^[a-z][a-z ’'-]{1,50}$/i.test(originalLabel) && !/\b(?:at|by|when|in|am|pm)\b/i.test(originalLabel))
      candidate += " for " + originalLabel;
  }
  const ask = (question: string): AlarmIntent => ({ kind: "clarify", question, original: source });
  if (/\b(?:every|weekdays?|weekends?|daily|weekly|repeat|next|recurring|silent|snooze|(?:mon|tues?|wed(?:nes)?|thurs?|fri|sat(?:ur)?|sun)(?:day)?)\b/i.test(candidate)) return;
  if (!/(?:\d|\b)[ap]\.?\s*m\.?\b|\bin (?:\d+|[a-z]+(?:[ -][a-z]+)?) (?:minutes?|mins?|hours?|hrs?)\b/i.test(candidate)) {
    const number = /\b(\d{1,2})(?::\d{2})?\b/.exec(candidate)?.[1];
    if (!number || (!/^0\d$/.test(number) && Number(number)<13) || number==="12")
      return ask(number ? "Do you mean AM or PM?" : "What time should I set the alarm for?");
  }
  if (/^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.test(candidate))
    candidate = "at " + candidate;
  // Use the shared zone/absolute-time validator. A cloud tool result is never allowed to authorize this write.
  const parsed = campusAlarm("set an alarm " + candidate, now, tz);
  if (!parsed?.alarm) return ask(parsed?.question ?? "What time should I set the alarm for?");
  const label = parsed.alarm.label === "Reminder" && location ? location[0]!.toUpperCase() + location.slice(1) : parsed.alarm.label;
  return { kind: "save", alarm: { ...parsed.alarm, label }, timeZone: tz };
}

export function isCurrentClassRequest(input: string, timetableContext = false) {
  const text = input.trim().replace(/[.!?]+$/, "").replace(/\s+/g," ")
    .replace(/^(?:(?:hey\s+)?kira[, ]+|abeg[, ]+)/i, "");
  if (/^(?:(?:what|which) class (?:am i (?:having|taking)|do i have|is (?:on|running|next))(?:(?: right)? (?:now|rn))?|what(?:'s| is) my (?:current|next) class|what(?:'s| is) on my timetable (?:right )?(?:now|rn)|(?:what|which) class i (?:get|dey get) (?:now|rn)|wetin i get for class (?:now|rn))$/i.test(text))
    return true;
  return timetableContext && /^(?:what (?:am i having|do i have)|wetin i get) (?:right )?(?:now|rn)$/i.test(text);
}
type ClassRow = { id?: string; title?: string; course_code?: string | null; venue?: string | null; day_of_week?: number; starts_at?: string; ends_at?: string; occurs_on?: string | null; status?: string };
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export function currentClass(rows: ClassRow[], now = Date.now(), nextOnly = false) {
  const local = localClock(now, "Africa/Lagos");
  const [day, clock] = local.split("T") as [string, string];
  const time = Date.parse(day + "T00:00:00Z"), weekday = new Date(time).getUTCDay();
  const entries = rows.filter(r=>r?.status==="ACTIVE" && typeof r.title==="string" && r.title.trim() &&
    typeof r.starts_at==="string" && timePattern.test(r.starts_at) && typeof r.ends_at==="string" && timePattern.test(r.ends_at) &&
    r.starts_at<r.ends_at && Number.isInteger(r.day_of_week) && r.day_of_week!>=0 && r.day_of_week!<=6 &&
    (!r.occurs_on || (datePattern.test(r.occurs_on) && Number.isFinite(Date.parse(r.occurs_on)))));
  if (!entries.length) return "You don't have any active classes saved in your timetable.";
  const answer = (r: ClassRow) => {
    const title = r.course_code && r.course_code.toLowerCase() !== r.title!.toLowerCase() ? r.course_code + " · " + r.title : r.title!;
    return title + " (" + r.starts_at + "–" + r.ends_at + ")" + (r.venue ? " at " + r.venue : "");
  };
  const during = entries.filter(r=>(r.occurs_on ? r.occurs_on===day : r.day_of_week===weekday) && r.starts_at!<=clock && clock<r.ends_at!);
  if (!nextOnly && during.length) return "On your timetable now: " + during.map(answer).join("; ") + " (WAT).";
  const upcoming = entries.flatMap(r=>{
    const offset = (r.day_of_week! - weekday + 7) % 7;
    const nextDay = r.occurs_on ?? new Date(time + (offset || (r.starts_at!>clock ? 0 : 7)) * 86400000).toISOString().slice(0, 10);
    return nextDay+"T"+r.starts_at > local ? [{ r, day: nextDay }] : [];
  }).sort((a,b)=>(a.day + a.r.starts_at).localeCompare(b.day + b.r.starts_at));
  const next = upcoming[0];
  if (!next) return "No upcoming classes are saved in your timetable.";
  return (nextOnly ? "Your next class is " : "No class right now. Next: ") + answer(next.r) + " · " +
    (next.day===day ? "today" : next.day) + " (WAT).";
}

export function noteRequest(input: string) {
  const text=input.trim().replace(/[.!?]+$/, "");
  const clean=text.replace(/^(?:(?:hey )?kira[, ]+|please )+/i, "")
    .replace(/^(?:this|that) (?:response|reply|answer|chart|table)(?: you (?:just )?gave me)?[, ]+(?=create (?:a )?note and save)/i,"");
  return !/\b(?:don't|don’t|do not|not|never|instead|how|example|if)\b/i.test(clean) &&
    /^(?:(?:can|could|would) you )?(?:create (?:a )?note and )?(?:(?:save|make|create|turn|put) (?:me )?(?:(?:that|this|your|the|last|previous)(?: (?:reply|response|answer|chart|table|explanation|summary))?|(?:a |an )?(?:formatted )?notes? (?:from|of) (?:this|that|the|your)(?: (?:reply|response|answer|chart|table|explanation|summary))?)(?: (?:as|into|in) (?:a |my )?(?:formatted )?notes?)?)\b/i.test(clean) &&
    /\b(?:notes?)\b/i.test(clean) && !/\b(?:email|send|share|publish|delete|replace|overwrite)\b/i.test(clean);
}
export function noteSource<T extends {text:string;personal?:unknown;quick?:unknown;actions?:unknown[]}>(
  request: string, turns: T[],
) {
  const targetChart = /\b(?:this|that|the|your|last|previous) chart\b/i.test(request);
  const targetTable = /\b(?:this|that|the|your|last|previous) table\b/i.test(request);
  return [...turns].reverse().find(turn => {
    if (turn.personal || turn.quick || turn.actions?.length || !turn.text.trim()) return false;
    const lines = turn.text.split(/\r?\n/);
    if (targetChart) return lines.some((line, i)=>{
      if (!/^ {0,3}\x60{3}chart\s*$/i.test(line)) return false;
      const close = lines.findIndex((l, j)=>j>i && /^ {0,3}\x60{3}\s*$/.test(l));
      return close>i && !!parseBarChart(lines.slice(i+1,close).join("\n"));
    });
    if (targetTable) return lines.some((_,i)=>!!tableAt(lines,i));
    return true;
  });
}
export function noteFromAnswer(id: string, answer: string, time = Date.now(), titleHint = ""): Book | undefined {
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id)) return;
  if (!answer.trim() || answer.length > 47_000) return;
  const heading = /^#{1,6} +([^\n]{1,100})$/m.exec(answer)?.[1];
  const title = (heading || titleHint || "Kira note").replace(/[*#\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 72) || "Kira note";
  const lines = answer.trim().split(/\r?\n/), content: string[] = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!fenced && /^ {0,3}\x60{3}chart\s*$/i.test(line)) {
      const end = lines.findIndex((l, j) => j > i && /^ {0,3}\x60{3}\s*$/.test(l));
      const chart = end>i ? parseBarChart(lines.slice(i+1,end).join("\n")) : undefined;
      if (chart) {
        const safe = (text: string) => text.replace(/[\\*#]/g, "\\$&");
        content.push("## " + safe(chart.title), ...chart.items.map(item=>"• "+safe(item.label)+": "+item.value));
        i=end; continue;
      }
    }
    if (/^ {0,3}\x60{3}/.test(line)) {
      fenced=!fenced;
      content.push(line);
    } else if (fenced) {
      content.push(line.replace(/[\\*#]/g,"\\$&"));
    } else {
      const table = tableAt(lines,i);
      if (table) {
        content.push(...table.rows.map((cells, j)=>cells.map(cell=>j===0 ? "**"+cell.replace(/[\\*]/g,"\\$&")+"**" : cell).join(" | ")));
        i=table.end;
      } else content.push(line.replace(/^#{4,6} /, "### "));
    }
  }
  const text = (/^#{1,3} /m.test(content[0] ?? "") ? "" : "# "+title+"\n\n") + content.join("\n");
  return text.length<=50_000 ? { id, title, updated: time, sources:[{id,name:title,kind:"note",text,selected:true}], chat:[], outputs:[] } : undefined;
}

export function alarmReceipt(exact: boolean, record: {label:string;fires_at?:string|null}|undefined, platform:string, timeZone:string, offline = false) {
  if (exact && record?.fires_at && Number.isFinite(Date.parse(record.fires_at))) {
    const time = new Intl.DateTimeFormat("en-NG", { timeZone, hour:"numeric", minute:"2-digit", day:"numeric", month:"short" }).format(new Date(record.fires_at));
    return record.label + " alarm set for " + time + "." + (offline ? " It rings even without a network." : "");
  }
  if (offline) return platform==="web" ? "You are offline, so I kept this alarm in the page. Keep KampusOne open for it to ring." :
    "You are offline, so I saved this alarm on your phone. Open Alarms to check that your phone allows it to ring.";
  return platform==="web" ? "Your alarm was saved. Browser reminders only work while KampusOne stays open." :
    "Your alarm was saved, but I couldn't verify an exact alarm on this phone. Open Alarms to check its status and permissions.";
}
