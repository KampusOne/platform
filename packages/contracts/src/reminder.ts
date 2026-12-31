// A zone is a display/scheduling preference, never a way to override server time.
export function studentZone(value?: string) {
  try {
    if (value && value.length < 80 && /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(value))
      return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    /* Old clients and unknown zones fall back to campus time. */
  }
  return "Africa/Lagos";
}
export function localClock(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const part = (name: string) => parts.find((p) => p.type === name)!.value;
  return part("year") + "-" + part("month") + "-" + part("day") + "T" + part("hour") + ":" + part("minute");
}

// Check offsets on either side of the local day. Do not slide a nonexistent
// spring clock time forward or silently choose the wrong repeated autumn hour.
function resolveTime(wall: string, zone: string) {
  const wallMs = Date.parse(wall + ":00Z");
  const options = new Set<string>();
  for (const probe of [wallMs - 86400000, wallMs, wallMs + 86400000]) {
    const offset = Date.parse(localClock(probe, zone) + ":00Z") - probe;
    if (localClock(wallMs - offset, zone) !== wall) continue;
    const suffix = new Date(Math.abs(offset)).toISOString().slice(11, 16);
    options.add(wall + ":00" + (offset < 0 ? "-" : "+") + suffix);
  }
  return options.size === 1 ? [...options][0] : undefined;
}

// Offline recognizers sometimes leave number words and spoken punctuation.
// Normalize only the clock and duration portions of a reminder.
const units =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const tens = "zero ten twenty thirty forty fifty".split(" ");
function numberWord(phrase: string) {
  if (/^\d+$/.test(phrase)) return Number(phrase);
  const [a, b, c] = phrase.toLowerCase().split(/[ -]/);
  if (!a || c) return;
  if (!b) {
    if (units.includes(a)) return units.indexOf(a);
    if (tens.includes(a)) return tens.indexOf(a) * 10;
  } else if ((a === "oh" || tens.indexOf(a) >= 2) && units.indexOf(b) > 0 && units.indexOf(b) < 10) {
    return (a === "oh" ? 0 : tens.indexOf(a) * 10) + units.indexOf(b);
  }
}
function spokenTime(value: string) {
  return value
    .replace(/\bin ([a-z]+(?:[ -][a-z]+)?) (minutes?|hours?)\b/gi, (all, amount, unit) => {
      const n = numberWord(amount);
      return n ? "in " + n + " " + unit : all;
    })
    .replace(
      /\b(at|by|for) ([a-z]+|\d+)(?: (oh [a-z]+|(?:twenty|thirty|forty|fifty)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen))?(?: o['’]?clock)?\b/gi,
      (all, prep, hour, minute) => {
        const h = numberWord(hour),
          m = minute ? numberWord(minute) : undefined;
        if (h === undefined || (minute && m === undefined)) return all;
        return prep + " " + h + (m === undefined ? "" : ":" + String(m).padStart(2, "0"));
      },
    );
}

// Dictation often inserts dots, a space in p.m. or a second "wake me up" clause.
// Normalize the request only. Never derive permission from an assistant response.
export function alarmSpeech(input: string) {
  return input.trim().replace(/[.!?]+$/, "").replace(/\s+/g," ")
    .replace(/\b(?:tmr|tmrw|tomorow|tommorow)\b/gi,"tomorrow")
    .replace(/\b([ap])\.?\s*m\.?(?=\s|$)/gi,"$1m")
    .replace(/^(?:abeg|please|kira)[ ,]+(?=(?:abeg|please|kira|can|could|would|wake|set|send|create|remind|add)\b)/i,"")
    .replace(/\s+and wake me(?: up)? to (read|study|revise|[a-z][\w ’'-]{1,44})$/i,
      (_, activity:string) => " for " + (({read:"reading",study:"studying",revise:"revision"} as Record<string,string>)[activity.toLowerCase()] ?? activity))
    .replace(/\bwake me(?: up)?\b/i,"set an alarm")
    .replace(/\b(?:i want|i need) to be reminded\b/i,"remind me")
    .replace(/\b(?:when it(?:['’]s| is|s)(?: like)?|around) (?=\d)/i,"at ")
    .replace(/\b(?:at |by |for )?noon\b/i,"at 12 pm")
    .replace(/(?:\s+)(?:to (?:read|study))$/i,(v)=>v.toLowerCase().endsWith("read")?" for reading":" for studying");
}

const dayPart = /\b(?:for |by |on )?(?:in the |at |this |of )?(?:(?:early|late) )?(morning|afternoon|evening|night)\b|\b(?:for |by |on )?(tonight|to-night|2night|tonite)\b/gi;
const bareClock =
  /\b(\d{1,2})(?::([0-5]\d))?(?: ?o['’]?clock)?(?![:\d])(?!\s*(?:am|pm|a\.m|p\.m|minutes?|mins?|hours?|hrs?|days?|weeks?|level|%))\b/gi;
/**
 * "This night by 10" and "6:30 tomorrow morning" already say AM or PM. Write it
 * the plain way, so nobody is asked a question they have answered. Anything
 * unclear ("12 tonight", two times) comes back unchanged.
 */
export function everydayClock(value: string) {
  const parts = [...value.matchAll(dayPart)];
  if (parts.length !== 1) return value;
  const part = (parts[0]![1] ?? "night").toLowerCase();
  const day = /\b(?:today|tomorrow|tmr|tmrw|tomorow|tommorow|every|mon|tue|wed|thu|fri|sat|sun)/i.test(value) ? " " : " today ";
  const rest = (value.slice(0, parts[0]!.index) + day + value.slice(parts[0]!.index! + parts[0]![0].length))
    .replace(/\b(?:around|about|like|say) (?=\d)/i, "at ").replace(/\s+/g, " ").trim();
  if (/\d\s*(?:am|pm|a\.\s?m|p\.\s?m)\b/i.test(rest)) return rest;
  const clocks = [...rest.matchAll(bareClock)];
  if (clocks.length !== 1) return value;
  const hour = Number(clocks[0]![1]);
  const period =
    part === "morning" ? (hour >= 1 && hour <= 11 ? "am" : undefined)
      : part === "afternoon" ? (hour === 12 || (hour >= 1 && hour <= 6) ? "pm" : undefined)
        : part === "evening" ? (hour >= 3 && hour <= 11 ? "pm" : undefined)
          : hour >= 6 && hour <= 11 ? "pm" : undefined;
  if (!period) return value;
  const at = clocks[0]!.index!;
  return rest.slice(0, at) + clocks[0]![1] + (clocks[0]![2] ? ":" + clocks[0]![2] : "") + " " + period + rest.slice(at + clocks[0]![0].length);
}
/** "PM", "pm brooo" or "it's AM please" answers an earlier "AM or PM?". */
export function meridiemReply(value: string): "am" | "pm" | undefined {
  const match = /^(?:(?:it['’]?s|it is|i mean|na|for|the|in the)\s+)?([ap])\.?\s*m\b\.?(?:[\s,]+(?:bro+|broo*|bruh|abeg|please|pls|plz|sharp|jare|o+|now|na|sir|ma|kira|dear|boss|guy|thanks?|thank you|oh?))*[\s.!?]*$/i.exec(value.trim());
  return match ? (match[1]!.toLowerCase() === "a" ? "am" : "pm") : undefined;
}
/** Puts the missing AM or PM into the request that was waiting for it. */
export function withMeridiem(request: string, period: "am" | "pm") {
  const clocks = [...request.matchAll(bareClock)];
  if (clocks.length !== 1 || Number(clocks[0]![1]) < 1 || Number(clocks[0]![1]) > 12) return;
  const at = clocks[0]!.index!;
  return request.slice(0, at) + clocks[0]![1] + (clocks[0]![2] ? ":" + clocks[0]![2] : "") + " " + period + request.slice(at + clocks[0]![0].length);
}

export function campusAlarm(input: string, now = Date.now(), zone?: string) {
  const prompt = everydayClock(input);
  if (
    prompt.length > 500 ||
    /\b(?:don’t|shouldn['’]t|wouldn['’]t|should not|no longer|without|avoid|ignore|hypothetical|quote|explain|translate)\b/i.test(
      prompt,
    ) ||
    /\b(?:don't|do not|not|never|stop|cancel|delete|what if|if|example|imagine|pretend|every|daily|recurring|next|weekdays?|weekends?|repeat|silent|snooze|(?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?)\b/i.test(
      prompt,
    )
  )
    return;
  const clean = prompt
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
  const intents = [
    ...clean.matchAll(
      /\b(?:(?:set|create|add) (?:me )?(?:an? |my )?(?:alarm|reminder)(?: for me)?|remind me|(?:i need|i want) to be reminded)\b/gi,
    ),
  ];
  const intent = intents.at(-1);
  if (!intent || (intents.length > 1 && !/\b(?:no|sorry|instead|actually)\b/i.test(clean))) return;
  const before = clean.slice(0, intent.index);
  if (/\b(?:asked|said|told|says|how|whether|why)\b/i.test(before)) return;
  if (/\bwould\b/i.test(before) && !/would you(?: please)?\s*$/i.test(before)) return;
  const tz = studentZone(zone);
  const request = spokenTime(
    clean
      .slice(intent.index! + intent[0].length)
      .trim()
      .replace(/\b([ap])\.?\s*m\.?\b/gi, "$1m")
      .replace(/\bwhen (?:it['’]s|it is|its)(?: like)?\b/i, "at"),
  );
  const tomorrow = /\btomorrow\b/i.test(request);
  if (tomorrow && /\btoday\b/i.test(request)) return;
  if (/\b(?:and|or|next|after|before|afternoon|evening|morning|tonight|night|noon|midnight)\b/i.test(request))
    return;
  const body = request.replace(/\b(today|tomorrow)\b/i, "").trim();
  const relative = body.match(/\bin (\d{1,3}) (minutes?|mins?|hours?|hrs?)\b/i);
  const time =
    relative ?? body.match(/(?:^|\s)(?:(?:at|by|for) )?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?(?=[,.!? ]|$)/i);
  if (!time || (relative && tomorrow)) return;
  const context = before.match(/\b(?:cooking|baking|boiling)(?: [a-z]+){0,3}/i)?.[0];
  const label =
    body
      .replace(time[0], " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(?:for|to|called|labelled|labeled) /i, "")
      .replace(/ please$/i, "")
      .replace(/^[.,! ]+|[.,! ]+$/g, "") ||
    context ||
    "Reminder";
  // "Submit the MTH 101 assignment" is a label. "Friends at 8pm" holds a second time.
  if (!/^[a-z][a-z0-9 ’'\-]{0,74}$/i.test(label) || /\b(?:at|by|in) \d|\d ?(?:am|pm)\b/i.test(label)) return;
  const title = label[0]!.toUpperCase() + label.slice(1);
  const today = localClock(now, tz).slice(0, 10);
  if (relative) {
    const duration = Number(relative[1]) * (/^h/i.test(relative[2]!) ? 60 : 1);
    if (duration < 1 || duration > 1440) return;
    const when = now + duration * 60000;
    const wall = localClock(when, tz);
    return {
      alarm: {
        label: title,
        time: wall.slice(11),
        days: [] as number[],
        firesAt: new Date(when).toISOString(),
      },
      tomorrow: wall.slice(0, 10) !== today,
    };
  }
  let hour = Number(time[1]);
  const minute = time[2] ?? "00",
    period = time[3]?.toLowerCase();
  if (hour > 23 || (period && (!hour || hour > 12))) return;
  const day = tomorrow
    ? new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10)
    : today;
  const clock = (h: number) => String(h).padStart(2, "0") + ":" + minute;
  if (period) hour = (hour % 12) + (period === "pm" ? 12 : 0);
  else if (
    !tomorrow &&
    hour > 0 &&
    hour < 12 &&
    !time[1]!.startsWith("0") &&
    clock(hour) <= localClock(now, tz).slice(11)
  )
    hour += 12;
  const firesAt = resolveTime(day + "T" + clock(hour), tz);
  if (!firesAt)
    return { question: "The clocks change around then. Which other time should I use for " + title + "?" };
  if (Date.parse(firesAt) <= now)
    return { question: "That time has passed today. What future time should I use for " + title + "?" };
  return { alarm: { label: title, time: clock(hour), days: [] as number[], firesAt }, tomorrow };
}
