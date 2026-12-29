import type { Repeat } from "./reminders";

/**
 * "Remind me tomorrow at 9 to call the printer", "every Monday at 8, send me the week in numbers".
 * Reads the time and the task out of such an order. Null when any part of the time is unclear: then the model reads it.
 */
export type Later = { task: string; due: Date; repeats: Repeat | null };
const HOUR = 3_600_000, DAY = 86_400_000, days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const dayName = "sun(?:day)?|mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thur?s?(?:day)?|fri(?:day)?|sat(?:urday)?", units: Record<string, number> = { min: 60_000, hour: HOUR, hr: HOUR, day: DAY, week: 7 * DAY };
const parts: Record<string, number> = { morning: 8, noon: 12, afternoon: 14, evening: 18, night: 20 };
const small: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, twenty: 20, thirty: 30, half: 0.5 };

export function readLater(message: string, now = Date.now()): Later | null {
  let text = message.replace(/\s+/g, " ").trim().replace(/^(?:(?:hey|hi|hello|please|pls|abeg|noah|okay|ok|oya|and|also)\b[ ,]*)+/i, "").replace(/[ ,]*\b(?:please|pls|abeg|okay|ok|thanks|thank you)\s*[.!]?$/i, "");
  const reminds = /^(?:can you |could you |will you )?(?:remind me|set (?:a |me a )?reminder|remember to remind me|help me remember)\b/i, wants = reminds.test(text);
  // An order without "remind me" counts only when it begins or ends with a time that repeats: "every Monday at 8, send me …".
  if (!wants && !/^every ?(?:day|week|month|morning|evening|night|sun|mon|tue|wed|thu|fri|sat)/i.test(text)) return null;
  text = " " + text.replace(reminds, "").trim() + " ";
  // Written this way because they are filled in from the small functions below.
  let hour = null as number | null, minute = 0, day = null as number | null, repeats = null as Repeat | null, wait = null as number | null, tonight = false as boolean;
  const today = new Date(now + HOUR), midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - HOUR;
  const take = (pattern: RegExp, use: (found: RegExpExecArray) => void) => { const found = pattern.exec(text); if (found) { use(found); text = (text.slice(0, found.index) + " " + text.slice(found.index + found[0].length)).replace(/\s+/g, " "); } return Boolean(found); };
  take(new RegExp(`(?<= )in (?:the next )?(half an|\\d{1,3}|${Object.keys(small).join("|")}) (min|hour|hr|day|week)(?:ute)?s?(?:'s)?(?: time)?(?=[ ,.])`, "i"), (found) => { const many = /^half/i.test(found[1]!) ? 0.5 : Number(found[1]) || small[found[1]!.toLowerCase()]!; wait = many * units[found[2]!.toLowerCase()]!; });
  if (!take(/(?<= )every ?(?:week ?day|working day)(?=[ ,.])/i, () => { repeats = "WEEKDAYS"; }))
    if (!take(new RegExp(`(?<= )every (${dayName})s?(?=[ ,.])`, "i"), (found) => { repeats = "WEEKLY"; day = days.findIndex((name) => name.startsWith(found[1]!.slice(0, 3).toLowerCase())); }))
      take(/(?<= )every ?(day|week|month|morning|evening|night)(?=[ ,.])/i, (found) => { const word = found[1]!.toLowerCase(); repeats = word === "week" ? "WEEKLY" : word === "month" ? "MONTHLY" : "DAILY"; if (parts[word]) hour = parts[word]!; });
  let at = null as number | null;
  if (repeats === null && wait === null) {
    if (!take(/(?<= )(?:the )?day after tomorrow(?=[ ,.])/i, () => { at = midnight + 2 * DAY; }))
      if (!take(/(?<= )(?:tomorrow|tmrw|tmr|2moro)(?=[ ,.])/i, () => { at = midnight + DAY; }))
        if (!take(/(?<= )tonight(?=[ ,.])/i, () => { at = midnight; tonight = true; }))
          if (!take(/(?<= )(?:later )?today(?=[ ,.])/i, () => { at = midnight; }))
            take(new RegExp(`(?<= )(?:on |this |next |by )(${dayName})(?=[ ,.])`, "i"), (found) => { day = days.findIndex((name) => name.startsWith(found[1]!.slice(0, 3).toLowerCase())); });
  }
  let said = false as boolean;
  take(/(?<= )(?:at |by |around )?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a\.m\.?|p\.m\.?|o'?clock)(?=[ ,.])/i, (found) => { hour = Number(found[1]) % 12 + (/^p/i.test(found[3]!) ? 12 : 0); minute = Number(found[2] ?? 0); if (/^o/i.test(found[3]!)) { hour = Number(found[1]); said = true; } })
    || take(/(?<= )(?:at|by|around) (\d{1,2})(?:[:.](\d{2}))?(?=[ ,.])/i, (found) => { hour = Number(found[1]); minute = Number(found[2] ?? 0); said = hour < 13; })
    || take(/(?<= )(?:at |by )(noon|midday)(?=[ ,.])/i, () => { hour = 12; });
  take(/(?<= )(?:in the |this |by )?(morning|noon|afternoon|evening|night)(?=[ ,.])/i, (found) => { const word = found[1]!.toLowerCase(); if (hour === null) hour = parts[word]!; else if (said && word !== "morning" && hour < 12) { hour += 12; said = false; } else if (word === "morning") said = false; if (at === null && day === null && repeats === null) at = midnight; });
  // "At 5" means the afternoon, "at 9" the morning.
  if (said && hour !== null && hour < (tonight ? 12 : 7)) hour += 12;
  if (hour !== null && (hour > 23 || minute > 59)) return null;
  // A second time, or a date that was not understood, is left to the model.
  if (/(?<= )(?:every|tomorrow|tonight|(?:next|this) (?:week|month|year)|\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)[a-z]* \d{1,2}|before|after|until|when|if|once)(?= )/i.test(text.slice(0, 60)) && !/^ (?:to|that|about|,)/i.test(text)) return null;
  if (wait === null && at === null && day === null && repeats === null && hour === null) return null;
  const task = text.trim().replace(/^[,.:;-]+\s*/, "").replace(/^(?:to|that|about|i (?:should|need to|have to|must)|for)\s+/i, "").replace(/[ ,;:-]+$/, "").replace(/\s+[.]$/, "").trim();
  if (task.length < 3 || /^(?:to|at|on|by|in)$/i.test(task)) return null;
  if (wait !== null) return { task, due: new Date(now + wait), repeats: null };
  const clock = (hour ?? 9) * HOUR + minute * 60_000;
  let due = (at ?? midnight) + clock;
  if (day !== null) { const ahead = (day - today.getUTCDay() + 7) % 7; due = midnight + ahead * DAY + clock; if (due <= now) due += 7 * DAY; }
  else if (at === null && due <= now) due += DAY;
  else if (at !== null && due <= now) { if (said && hour !== null && hour < 12 && due + 12 * HOUR > now) due += 12 * HOUR; else return null; }
  if (repeats === "WEEKDAYS") while ([0, 6].includes(new Date(due + HOUR).getUTCDay())) due += DAY;
  return { task, due: new Date(due), repeats };
}
