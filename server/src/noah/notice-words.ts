import type { AccountPart } from "../lib/people-group";
import { partIn } from "./set-up";
import type { Screen } from "./tools";

/* Orders to write to people, read without a model. He gives most of them while the free allowance is used up. */
export type NoticeOrder = { everyone: boolean; hours: number | null; without: AccountPart | null; /** A school or a group of schools, as he names it. */ place: string | null; /** "Send them a notification": the people we just spoke about. */ them: boolean; /** "… and for Gideon": people he adds by name. */ names: string[]; message: string; title: string; button: string | null; opens: Screen | null };
const straight = (text: string) => text.normalize("NFKC").replace(/[’‘`´]/g, "'");
const cues = [/\b(?:telling|tell|asking|ask|reminding|remind|informing|inform|urging|urge|letting|let) (?:them|him|her|everyone|everybody|all of them)\b(?: know)?(?: (?=to\b)| (?:that|about))?[ ,:]*/i, /\b(?:saying|that says?|to say|say|with the (?:message|words|text))\b[ ,:]*/i, /\bthat\b(?! (?:sign|join|regist|have|has|haven|hasn|did|do|are|is|were|was|use|just|open|take|lead|bring|go|send)\w*)[ ,:]*/i, /\s(?=to (?:add|upload|complete|set|finish|update|check|open|join|buy|pay|download|verify|choose|fill|start|read|watch|try|come|submit|register)\b)/i, /:\s+(?=\S)/];
const places: [RegExp, Screen][] = [[/upload.*time ?table|time ?table.*(?:upload|import)/,"upload"], [/(?:choose|select|set up).*?(?:school|university|institution)/,"school"], [/appeals?/,"appeals"], [/plans?|subscription/,"plans"], [/settings?/, "settings"], [/profiles?|account/, "profile"], [/time ?tables?/, "timetable"], [/c?gpa|results?|grades?/, "results"], [/stud(?:y|ying)|notebooks?/, "study"], [/kira/, "kira"], [/feeds?|posts?|timeline/, "feed"], [/stores?|market(?:place)?|shops?/, "store"], [/tutorials?|videos?/, "tutorials"], [/events?/, "events"], [/maps?/, "map"], [/messages?|chats?|dms?/, "messages"], [/calendar/, "calendar"], [/support|help/, "support"], [/notifications?|alerts?/, "alerts"]];
const freshWords = /\b(?:sign(?:ed|s)?[ -]?up|joined|registered|new(?:ly)? (?:\d+ )?(?:users?|people|students?|accounts?|members?)|newcomers?)\b/i;
/** "In the last 24hrs", "today", "since yesterday", "this week", in hours. */
export function hoursIn(text: string, now = new Date()): number | null {
  const said = text.toLowerCase(), hours = /\b(\d{1,3}) ?(?:h|hrs?|hours?)\b/.exec(said), days = /\b(\d{1,2}) ?days?\b/.exec(said), lagos = new Date(now.getTime() + 3_600_000).getUTCHours() + 1;
  return hours ? Number(hours[1]) : days ? Number(days[1]) * 24 : /\byesterday\b/.test(said) ? lagos + 24 : /\btoday\b|\bthis morning\b/.test(said) ? lagos : /\b(?:this|last|past) week\b/.test(said) ? 168 : /\b(?:this|last|past) month\b/.test(said) ? 720 : null;
}
/** "They need to set up their timetable" said about readers becomes "Please set up your timetable" said to them. */
export function toReader(words: string, about = true): string {
  const order = /^(?:to\s+|(?:that\s+)?(?:they|he|she|you|users?|students?|people|everyone|everybody)\s+(?:all\s+)?(?:should|must|needs?\s+to|have\s+to|has\s+to|are\s+to|is\s+to|ought\s+to)\s+)(?:(?:please|all|also)\s+)*/i, asked = order.test(words), rest = words.replace(order, "");
  const said = about || asked ? rest.replace(/\b(?:they|he|she)(?:'re| are|'s| is)\b/gi, "you are").replace(/\b(?:they|he|she)\s+(?:have not|has not|haven't|hasn't|havent|hasnt)\b/gi, "you haven't").replace(/\b(?:they|he|she)\s+ha(?:ve|s)\b/gi, "you have").replace(/\b(?:they|he|she)\b/gi, "you").replace(/\btheirs\b/gi, "yours").replace(/\b(?:their|his)\b/gi, "your").replace(/\bher (?=\p{L})/giu, "your ").replace(/\b(?:themselves|himself|herself)\b/gi, "yourself").replace(/\b(?:them|him|her)\b/gi, "you") : rest;
  return ((asked ? "Please " : "") + said).replace(/\bset-up\b/gi, "set up").replace(/\bsetup (?=(?:your|the|an?|my|our)\b)/gi, "set up ").replace(/\b(if you haven't) (?=to\b)/gi, "$1, ").replace(/\s+/g, " ").trim().replace(/^./, (letter) => letter.toUpperCase()).replace(/([^.!?…])$/, "$1.").slice(0, 600);
}
/** A short title for words that came without one. */
export const titleFor = (message: string) => /^please\b/i.test(message) && /\b(?:time ?tables?|profile|school|universit(?:y|ies)|department|account)\b/i.test(message) ? "Finish setting up KampusOne" : message.length > 60 ? message.slice(0, 57).replace(/\s+\S*$/, "") + "…" : message.replace(/\.$/, "");
export function readNotice(text: string): NoticeOrder | null {
  const plain = straight(text).replace(/<?https?:\/\/\S+>?/g, " ").replace(/[ \t]+/g, " ").trim();
  const cue = cues.map((pattern) => pattern.exec(plain)).find((found) => found && plain.slice(found.index + found[0].length).trim().length >= 4);
  if (!cue) return null;
  const who = plain.slice(0, cue.index), after = plain.slice(cue.index + cue[0].length);
  // What he says about the button or about other people is no part of the message.
  const words = after.split(/\n|(?:[.;,]\s*|\s+(?:and|then)\s+|\s+)(?:also )?(?:add|put|include|attach|with|give it) (?:a |an |the )?["“']?[\w' ]{2,24}?["”']? ?button\b|[.;,]?\s+(?:and |also )*send (?:it |this )*(?:also )?to (?:this|that|the|my)\b/i)[0]!.replace(/[ ,]*\b(?:okay|ok|please|pls|abeg|too)\s*[.!]?$/i, "").trim();
  if (words.length < 4) return null;
  const aim = who.toLowerCase(), fresh = freshWords.test(aim), open = /\b(?:without|no|not|never|haven't|hasn't|have not|has not|yet to|missing|lack(?:s|ing)?|don't have|dont have|havent|incomplete)\b/.test(aim) ? partIn(aim) : undefined;
  const thing = open ? { timetable: "your timetable", school: "your school", department: "your department and level", photo: "a profile picture" }[open] : null, short = thing && words.length < 40 ? words.replace(/\b(?:it|them)\b/i, thing) : words;
  const message = toReader(short, /\b(?:them|him|her|everyone|everybody)\b/i.test(cue[0]));
  const named = /\bbutton (?:(?:called|named|saying|labell?ed|with) )?["“']?((?!that\b|which\b|to\b)[\w' ]{2,24}?)["”']? (?:that|which|to|and)\b([^\n.]{0,80})/i.exec(plain), button = named ?? /\b(?:add|put|include|attach|with|give it) (?:a |an |the )?["“']?((?!an? )[\w' ]{2,24}?)["”']? ?button\b([^\n.]{0,80})/i.exec(plain), where = button ? places.find(([pattern]) => new RegExp("\\b(?:" + pattern.source + ")\\b", "i").test(button[2]!))?.[1] ?? null : null;
  const place = /\b(?:students?|users?|people|everyone|everybody|members|those) (?:in|at|from|of) (?:the )?((?!kampusone|the app|last|past)[\p{L}][\p{L} ,&'-]{1,60}?)\s*$/iu.exec(who.replace(/[ ,]*\b(?:and|please|pls|with|an?|about it)\s*$/i, ""))?.[1]?.trim() ?? null;
  return {
    everyone: !fresh && !open && !place && /\b(?:everyone|everybody|all|every (?:user|student|one|person))\b/.test(aim), hours: fresh ? hoursIn(aim) ?? 168 : null, without: open ?? null, place, them: !fresh && !open && !place && /\b(?:send|notify|give|tell|message) (?:to )?(?:them|these people|those people|all of them|the (?:\w+ )?(?:of them|people))\b/.test(plain.toLowerCase()),
    names: [...aim.matchAll(/\b(?:and|also|plus|,)\s*(?:also\s+)?(?:for|to)\s+(?!the\b|all\b|every|people\b|users?\b|students?\b|new\b|them\b|him\b|her\b|this\b|that\b|those\b)(@?[\p{L}][\p{L}\d_.'-]{1,30})/gu)].map((found) => found[1]!),
    message, title: titleFor(message), button: button && where ? button[1]!.trim().replace(/^./, (letter) => letter.toUpperCase()) : null, opens: where,
  };
}

/** Whom he names for words that are written already: "send to Gideon too @warrior", "send it to the new 4 users since yesterday and to gideon". */
export type Aim = { /** "Send" goes out now, "add" waits for his yes. */ now: boolean; /** Besides those who have it already. */ too: boolean; everyone: boolean; /** Accounts that joined since then, and how he says it. */ since: { at: string; words: string } | null; /** How many new accounts he expects. */ expects: number | null; /** "@warrior", an ID, or a name. */ names: string[] };
export function aimIn(text: string, now = new Date()): Aim | null {
  let plain = " " + straight(text).replace(/<?https?:\/\/[^\s<>]+>?/g, (link) => " " + (/\/s\/profile\/([0-9a-f-]{36})/i.exec(link)?.[1] ?? "") + " ").toLowerCase().replace(/[.!?]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim() + " ";
  plain = plain.replace(/\b(?:please|pls|abeg|noah|okay|ok|bro|boss|right now|now|jare|sha)\b/g, " ").replace(/^\s*(?:(?:yes|yeah|yh|yep|oya|and|also|then|so)\b[ ,]*)*/, "");
  // A push belongs to every notice, so asking for one changes nothing.
  plain = plain.replace(/(?:,|\band\b)?\s*(?:also )?(?:(?:add|with|as|include|both) )?(?:the |a |an )?\b(?:push|in-? ?app)(?: and (?:push|in-? ?app))?(?: notifications?| notices?)?(?: too| also| as well)?(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  const verb = /^(?:re-?)?(?:send|forward|add|include|push)\b/.exec(plain)?.[0];
  if (!verb || plain.length > 220) return null;
  const aim: Aim = { now: !/^(?:add|include)/.test(verb), too: /\b(?:too|also|as well|besides)\b/.test(plain) && !/\balso send\b/.test(plain) || /^(?:add|include)/.test(verb), everyone: false, since: null, expects: null, names: [] };
  for (const part of plain.split(/\s*(?:\b(?:also|and|then|plus)\b|,|&)\s*/)) {
    const who = part.replace(/^(?:(?:re-?)?(?:send|forward|add|include|push)\b\s*)?(?:(?:it|this|that|the (?:same )?(?:notice|notification|message|one))\b\s*)?(?:to\s+|for\s+)?/, "").replace(/\s*\b(?:too|as well|again|besides)$/, "").replace(/^the (?=new\b|\d|people\b|users?\b|students?\b|ones?\b|last\b|same\b)/, "").trim(), handle = /@([a-z0-9_.]{2,30})/.exec(who)?.[1], id = /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/.exec(who)?.[0];
    if (!who) continue;
    if (handle || id) { if (who.split(" ").length > 5) return null; aim.names.push(id ?? "@" + handle); continue; }
    if (/^(?:everyone|everybody|all(?: (?:the )?(?:users|students|people))?)$/.test(who)) { aim.everyone = true; continue; }
    if (freshWords.test(who)) {
      const rest = who.replace(/\b(?:new|\d+|users?|people|students?|accounts?|members?|ones?|guys|that|who|have|has|just|recently|joined|signed ?-?up|registered|since|from|in|within|today|yesterday|the|last|past|this|morning|hours?|hrs?|h|days?|till|until|week|us|app|kampusone)\b/g, " ").trim(), hours = hoursIn(who, now);
      if (rest || !hours) return null;
      const midnight = Math.floor((now.getTime() + 3_600_000) / 86_400_000) * 86_400_000 - 3_600_000, since = /\byesterday\b/.test(who) ? { at: midnight - 86_400_000, words: "since yesterday" } : /\btoday\b|\bthis morning\b/.test(who) ? { at: midnight, words: "today" } : { at: now.getTime() - hours * 3_600_000, words: "in the last " + (hours % 24 || hours === 24 ? hours + " hours" : hours / 24 + " days") };
      aim.since = { at: new Date(since.at).toISOString(), words: since.words }; aim.expects = Number(/\b(\d{1,3}) (?:new |users?|people|students?|accounts?|members?)/.exec(who)?.[1] ?? 0) || null;
      continue;
    }
    // One to three words are a name. Anything longer, and every word about a notice, says something else.
    if (!/^[\p{L}][\p{L}'-]*(?: [\p{L}][\p{L}'-]*){0,2}$/u.test(who) || /\b(?:it|them|him|her|me|us|again|this|that|notifications?|notices?|messages?|e-?mails?|posts?|stor(?:y|ies)|reminders?|news|later|tomorrow|when|if|about|to|for|school|university|state|students?|users?|people)\b/.test(who)) return null;
    aim.names.push(who);
  }
  return aim.names.length || aim.since || aim.everyone ? aim : null;
}
