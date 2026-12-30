/**
 * What a message to people says about the calendar, checked before it goes out. Models count days badly, and so does somebody who
 * dictates in a hurry: on 30 December fifty people got an email that promised forty days to Christmas.
 */
const DAY = 86_400_000;
/** The day in Nigeria as midnight UTC, so that days can be counted. */
const today = (now: Date) => { const here = new Date(now.getTime() + 3_600_000); return Date.UTC(here.getUTCFullYear(), here.getUTCMonth(), here.getUTCDate()); };
const said = (time: number) => new Date(time).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
/** Easter Sunday of a year in the Gregorian calendar. */
function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}
const on = (month: number, day: number) => (year: number) => Date.UTC(year, month - 1, day);
const feasts: [string, string, (year: number) => number][] = [
  ["Christmas", "christmas(?: day)?|xmas|x-mas", on(12, 25)], ["Boxing Day", "boxing day", on(12, 26)], ["New Year", "(?:the )?new[- ]year(?:['’]?s)?(?: day)?", on(1, 1)], ["Valentine's Day", "valentine(?:['’]?s)?(?: day)?", on(2, 14)],
  ["Easter", "easter(?: sunday)?", easter], ["Workers' Day", "workers?['’]?s?['’]? day", on(5, 1)], ["Children's Day", "children['’]?s['’]? day", on(5, 27)], ["Democracy Day", "democracy day", on(6, 12)], ["Independence Day", "independence day", on(10, 1)],
];
const feastOf = (text: string) => feasts.find(([, pattern]) => new RegExp(`^(?:${pattern})$`, "i").test(text));
const ones = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"], tens = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function numberOf(text: string) {
  if (/^\d+$/.test(text)) return Number(text);
  if (/hundred/i.test(text)) return 100;
  return text.toLowerCase().split(/[- ]/).reduce((sum, word) => sum + (tens.includes(word) ? (tens.indexOf(word) + 2) * 10 : ones.indexOf(word) + 1), 0);
}
const event = feasts.map(([, pattern]) => pattern).join("|"), amount = `(\\d{1,3}|(?:${tens.join("|")})(?:[- ](?:${ones.slice(0, 9).join("|")}))?|${[...ones].reverse().join("|")}|(?:a |one )?hundred)`, unit = "(day|week|month)s?";
const ahead = new RegExp(`\\b${amount}[- ]*${unit}(?:[- ](?:more|left|remaining|to go))*[- ](?:to|until|till|til|before|away from)[- ](?:go (?:to|until|till|before) )?(?:this |the |next )?(${event})\\b`, "gi");
const behind = new RegExp(`\\b(${event})(['’]s| is| comes|[:,–—-])?((?: (?:just|only|now|about|exactly|coming|in))*) ${amount}[- ]*${unit}( away| left| to go| from (?:now|today))?\\b`, "gi");
const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"], weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const month = `(${months.map((name) => (name === "may" ? name : `${name.slice(0, 3)}(?:${name === "september" ? "t|" : ""}${name.slice(3)})?`)).join("|")})\\.?`;
const dayFirst = new RegExp(`\\b(${weekdays.join("|")}),? (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${month}(?:,? (20\\d\\d))?\\b`, "gi"), monthFirst = new RegExp(`\\b(${weekdays.join("|")}),? ${month} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (20\\d\\d))?\\b`, "gi");
const monthOf = (text: string) => months.findIndex((name) => name.startsWith(text.toLowerCase().replace(".", "").slice(0, 3)));

/** "Christmas was 5 days ago, and the next one is in 360 days", or "Christmas is in 47 days, on Friday, 25 December 2026". */
function where([name, , day]: (typeof feasts)[number], now: number) {
  const year = new Date(now).getUTCFullYear(), all = [year - 1, year, year + 1].map(day), next = all.find((time) => time >= now)!, last = all.filter((time) => time < now).at(-1)!, left = Math.round((next - now) / DAY), gone = Math.round((now - last) / DAY);
  return { left, words: left === 0 ? name + " is today" : gone <= 60 && left > 60 ? `${name} was ${gone === 1 ? "yesterday" : gone + " days ago"}, and the next one is in ${left} days` : `${name} is ${left === 1 ? "tomorrow" : `in ${left} days, on ${said(next)}`}` };
}

/** What does not fit the calendar, in sentences for the owner. Empty when everything fits. */
export function calendarFaults(text: string, at = new Date()): string[] {
  const now = today(at), faults = new Map<string, string>(), plain = text.replace(/\*\*|__/g, "").replace(/[\u00a0\u202f]/g, " ").replace(/\u2011/g, "-");
  // "Our last email said 40 days to Christmas. Sorry." repeats a mistake to correct it.
  const corrects = (from: number, length: number) => /\b(?:said|say|told|wrote|meant|mistake\w*|wrong\w*|sorry|apolog\w*|mix(?:ed)?[- ]?up|error|oops|instead of|not|correction|corrected|last (?:e-?mail|mail|message|notice)|previous|earlier)\b/i.test(plain.slice(Math.max(...[".", "!", "?", "\n"].map((end) => plain.lastIndexOf(end, from - 1))) + 1, from) + " " + (/^[^.!?\n]*/.exec(plain.slice(from + length))?.[0] ?? ""));
  const count = (match: RegExpExecArray, feast: string, number: string, size: string) => {
    const found = feastOf(feast), quote = match[0];
    if (!found || corrects(match.index, quote.length)) return;
    const { left, words } = where(found, now), claimed = numberOf(number) * (size.toLowerCase() === "day" ? 1 : size.toLowerCase() === "week" ? 7 : 30.4), room = size.toLowerCase() === "day" ? 1 : size.toLowerCase() === "week" ? 4 : 16;
    if (Math.abs(claimed - left) > room && !faults.has(found[0] + "count")) faults.set(found[0] + "count", `${words}, so “${quote.trim()}” is not right.`);
  };
  for (const match of plain.matchAll(ahead)) count(match, match[3]!, match[1]!, match[2]!);
  for (const match of plain.matchAll(behind)) if (/['’]s|is|comes/i.test(match[2] ?? "") || /\bin\b/i.test(match[3] ?? "") || match[6]) count(match, match[1]!, match[4]!, match[5]!);
  const christmas = where(feasts[0]!, now);
  const wish = /\b(?:christmas|xmas)\b[^.!?\n]{0,40}\bin advance\b|\bin advance\b[^.!?\n]{0,30}\b(?:christmas|xmas)\b/i.exec(plain);
  if (christmas.left > 90 && wish && !corrects(wish.index, wish[0].length)) faults.set("advance", `${christmas.words}, so a wish “in advance” does not fit.`);
  const check = (weekday: string, day: number, index: number, year: string | undefined) => {
    const exists = (time: number) => new Date(time).getUTCMonth() === index, here = new Date(now).getUTCFullYear(), all = (year ? [Number(year)] : [here - 1, here, here + 1]).map((entry) => Date.UTC(entry, index, day)).filter(exists).sort((a, b) => Math.abs(a - now) - Math.abs(b - now));
    if (!all.length) { faults.set("none" + day + index, `There is no ${day} ${months[index]!.charAt(0).toUpperCase() + months[index]!.slice(1)}${year ? " " + year : ""}.`); return; }
    // Without a year the nearest one is meant when it is close. Otherwise any of the three may be.
    const likely = Math.abs(all[0]! - now) < 120 * DAY ? all.slice(0, 1) : all;
    if (!likely.some((time) => weekdays[new Date(time).getUTCDay()] === weekday.toLowerCase())) faults.set("day" + likely[0], `${said(likely[0]!).replace(/^\w+, /, "")} is a ${said(likely[0]!).split(",")[0]}, not a ${weekday.charAt(0).toUpperCase() + weekday.slice(1).toLowerCase()}.`);
  };
  for (const [, weekday, day, name, year] of plain.matchAll(dayFirst)) check(weekday!, Number(day), monthOf(name!), year);
  for (const [, weekday, name, day, year] of plain.matchAll(monthFirst)) check(weekday!, Number(day), monthOf(name!), year);
  const list = [...faults.values()].slice(0, 3);
  return list.length ? [`Today is ${said(now)}.`, ...list] : [];
}
/** He was told and wants it all the same. */
export const insists = (question: string) => /\b(?:anyway|anyhow|regardless|still (?:send|post|prepare|want)|as (?:it is|i (?:said|wrote|told you))|like that|leave it|i know|(?:it|that)(?:['’]s| is) (?:fine|ok|okay|correct|intentional)|just (?:send|post|do) (?:it|am))\b/i.test(question);
/** The answer of a tool that will not prepare it. Null when nothing is wrong or he insists. */
export function wrongDates(text: string, question: string) {
  const faults = calendarFaults(text);
  return faults.length && !insists(question) ? { prepared: false, error: faults.join(" ") + " I have not prepared it. What should it say?", next: "Tell him this in your own words and offer the version that fits today. If he wants it exactly like this, prepare it again." } : null;
}
