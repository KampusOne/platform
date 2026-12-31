import { headingSchool, shortNames, titleOf, type Place } from "../noah/places";

/**
 * What is really printed in a student's own source: which paper it is, and its questions with their numbers.
 * Kira asks these word for word and names the paper. No model decides it, so a year or a number that is not printed
 * is never handed to her.
 */
export type SourceQuestion = { number: number; /** "Section B", when the paper has sections. */ part: string | null; text: string; page: number | null; marks: number | null; /** How many lettered answers it offers. */ options: number; /** The answer or solution that the paper itself prints. */ answer: string | null; /** Nothing of it was cut off by the excerpt. */ whole: boolean };
export type SourcePaper = {
  source: number | null; name: string; kind: "paper" | "test" | "assignment" | "exercise" | "questions"; school: string | null; course: string | null; title: string | null; session: string | null; semester: string | null;
  /** "Answer any four questions". */ rule: string | null; /** "Exercise 2.1", in notes. */ heading: string | null; questions: SourceQuestion[];
};
export type StudySource = { number: number | null; name: string; text: string };

const words: Record<string, number> = Object.fromEntries("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ").map((word, index) => [word, index + 1]));
/** "Question 3", "QUESTION THREE", "Q3a." */
const named = new RegExp("^(?:questions?|ques|qst|que|q)\\s*\\.?\\s*(?:no\\s*\\.?|number)?\\s*(\\d{1,3}|" + Object.keys(words).join("|") + ")(?!\\d|[b-z]{2}|\\s*(?:to|and|&|[-–])\\s*\\d)(?:\\s*\\(([a-h])\\)|([a-h])(?=[.):\\s]))?\\s*(?:[.):\\]–-]+\\s*)?(.*)$", "i");
/** "3.", "3)", "(3)". A decimal such as 3.5 is none. */
const plain = /^\(?(\d{1,3})(?:\s*[)\]:]|\s*\.(?!\d))\s*(.*)$/;
/** "3a.", "3 (a)", "3a State". */
const lettered = /^(\d{1,3})\s*(?:[.)]\s*)?(\([a-h]\)|[a-h][.)]|[a-h](?=\s+[A-Z“"]))\s*(.*)$/;
/** "3 State the law": only in a paper, after the number before it. */
const bare = /^(\d{1,3})[,;]?\s+(?=[A-Z“"(])(.*)$/;
const tasks = "state|define|explain|describe|discuss|calculate|compute|find|determine|derive|prove|show|evaluate|solve|simplify|expand|factori[sz]e|differentiate|integrate|sketch|draw|plot|list|mention|outline|enumerate|name|give|write|convert|express|estimate|obtain|construct|design|compare|contrast|distinguish|identify|classify|highlight|account|verify|deduce|examine|analy[sz]e|assess|justify|comment|translate|balance|tabulate|trace|summari[sz]e|illustrate|critici[sz]e|formulate|predict|resolve|demonstrate|elucidate|itemi[sz]e|advise|expatiate|elaborate";
const more = tasks + "|complete|fill|choose|select|match|label|locate|use|apply|prepare|record|pass|post|draft|consider|read";
const order = (verbs: string) => new RegExp("(?:^|[.;:)\\]?,\"”’']\\s*|\\b(?:and|hence|then|also|or|briefly|clearly|to|you)\\s+)(?:" + verbs + ")\\b", "i"), orders = order(more), studies = order(tasks), verbFirst = new RegExp("^(?:" + more + ")\\b", "i");
const asksWhat = /\?|_{3,}|\.{4,}|\b(?:what|which|why|how|who|whose|when|where) (?:is|are|was|were|do|does|did|can|of|many|much|would|will|should|has|have|the|type|two|three|factors?)\b/i;
const page = /^\[Page (\d{1,5})\]$/i, cutHere = /^(?:…|\.\.\.)$/, cutText = /^\[(?:Selected excerpts only|Document source:[^\]]*Selected source excerpts)[^\]]*\]/im;
const noise = /^(?:p\.?\s?t\.?\s?o\.?|please turn over|turn over|good ?luck!*|cam ?scanner|scanned (?:with|by) .{2,30}|page \d+(?: (?:of|\/) ?\d+)?|\[Verify unclear text before using\]|\[Document source:.*|\[Selected excerpts.*|[-_=*·•.\s]+)$/i;

const session = /\b((?:19|20)\d\d)\s*[/–—-]\s*((?:19|20)?\d\d)\b/, semester = /\b(first|second|1st|2nd|harmattan|rain|alpha|omega|third)\s+semester\b/i;
const paperWord = /\b(?:semester|degree|final|mid-?semester|promotion|professional|sessional|supplementary|resit)\s+(?:exam(?:ination)?s?|test)\b|\bexaminations?\b|\bexam(?:s| paper| questions?)?\b|\bpast questions?\b|\bpost[- ]?utme\b|\butme\b/i, testWord = /\b(?:continuous assessment|c\.a\.?(?: test)?|test|quiz|mid-?semester)\b/i, taskWord = /\b(?:assignment|tutorial (?:questions?|sheet|problems)|problem (?:set|sheet)|take[- ]home)\b/i;
const ruleWord = /\b(?:answer|attempt|do)\s+(?:all|any|only|question|both|either|at least|one|two|three|four|five|six|seven|eight|ten|\d{1,3})\b.{0,110}/i, compulsory = /^(?:is|are|and|or|carr(?:y|ies)|has|have|must|should|in)\b/i;
const exercise = /^(?:(?:chapter|unit|module|section)\s+[\w.]{1,6}\s*[:.–-]?\s*)?((?:(?:end[- ]of[- ](?:chapter|unit|module) |self[- ]?assessment |review |revision |practice |practise |tutorial |further |worked |class ?)?(?:exercises?|questions?|problems?|assignments?|quiz))(?:\s+[\dA-Z][\d.]{0,5})?|test yourself|check your understanding|self[- ]?assessment)\s*[:.]?$/i;
const section = /^(?:section|part)\s+([A-F]|[IVX]{1,4}|one|two|three|four|\d)\b\s*[:.)–-]*\s*(.{0,140})$/i;
const course = /\b([A-Z]{2,4})\s?-?\s?(\d{3})[A-Z]?\b/, notCourse = /^(?:THE|AND|FOR|OF|IN|TO|NO|PAGE|TEL|BOX|ISO|YEAR|MARK|TIME|ROOM|HALL|ALL|ANY)$/;
/** "ANSWERS" and a list of letters at the end, or a marking guide. */
const keyWord = /^(?:the )?(?:answers?|answer (?:key|sheet)|key|solutions?|marking (?:guide|scheme)|answers? to .{3,40})(?: (?:to|for) .{3,40})?\s*[:.]?$/i, answered = /(?:^|\n|[ ,;(])(?:(?:the )?(?:correct |right )?(?:answers?|ans|option)(?: is)?|solution|soln?)\s*[:.=–-]+\s*(?=\S)/i;
/** Words that only a heading of a paper needs. Every other line is passed over quickly, because a document has a thousand of them. */
const headWord = /sess|semester|exam|test|past q|utme|course|title|^time|durat|instruct|universit|polytech|college|institut|academy|facult|depart|programme|level|assign|tutorial|problem|quiz|take.home|^date|\d{3}/i;
function count(line: string) { let words = 1; for (let at = line.indexOf(" "); at >= 0; at = line.indexOf(" ", at + 1)) words++; return words; }
/** Written in capitals. */
function loud(line: string) { let large = 0, small = 0; for (let at = 0; at < line.length; at++) { const code = line.charCodeAt(at); if (code >= 65 && code <= 90) large++; else if (code >= 97 && code <= 122) small++; } return large + small > 3 && large / (large + small) > 0.7; }
const ended = (line: string | undefined) => !line || /(?:[.?!)\]:;”"]|\bmarks?|\bmks?)$/i.test(line);
const years = (found: RegExpExecArray) => found[1] + "/" + (found[2]!.length === 2 ? found[1]!.slice(0, 2) + found[2] : found[2]);

/** "UNIBEN", or the full name of a school without a well-known short one. */
const schoolOf = (line: string, schools: readonly Place[]) => { const school = headingSchool(line, schools); return school ? shortNames(school)[0] ?? titleOf(school) : null; };

/** "[1] Name" heads each source in a notebook's question. Its text goes on until the next number. */
export function studySources(text: string): StudySource[] {
  const found: StudySource[] = [], start = text.search(/^\[1\] \S/m);
  let blank = true;
  for (const line of start < 0 ? [] : text.slice(start).split("\n")) {
    const head = /^\[(\d{1,2})\] (\S.*)$/.exec(line.trim());
    if (head && blank && Number(head[1]) === found.length + 1) found.push({ number: found.length + 1, name: head[2]!.trim(), text: "" });
    else if (found.length) found.at(-1)!.text += line + "\n";
    blank = !line.trim();
  }
  return found;
}

/** A reader sometimes gives a whole page as one line. Possible beginnings of a question get a line of their own; a wrong one is joined again. */
const unfold = (line: string) => line.length < 90 || !/\d\s*[.)]|QUESTION/i.test(line) ? [line] : line.replace(/(?<=[.?!;:)\]”"%_]|\bmarks?|\bmks?)\s+(?=(?:(?:QUESTION|Question|Q)\s*\.?\s*)?\(?\d{1,3}\s*[.)]\s*(?:\(?[a-h][.)]\s*)?[A-Z“"(])/g, "\n").replace(/\s+(?=QUESTION\s+(?:\d|[A-Z]{3}))/g, "\n").split("\n");

/** Lettered answers, A to at least C, in this order. Parts of a question such as (a) State … (b) Derive … are none. */
export function answersIn(text: string) {
  const at: { start: number; end: number }[] = [];
  for (const found of text.matchAll(/(?:^|[\s?.:;,)])\(?([A-Ea-e])\s*[.):\]]\s*(?=\S)/g)) if (found[1]!.toUpperCase().charCodeAt(0) - 65 === at.length) at.push({ start: found.index, end: found.index + found[0].length });
  if (at.length < 3) return 0;
  return at.every((entry, index) => { const part = text.slice(entry.end, at[index + 1]?.start ?? text.length).trim(); return part.length < 130 && !verbFirst.test(part) && !/\(\d{1,2}\s*(?:marks?|mks?)\)/i.test(part); }) ? at.length : 0;
}
const asks = (question: Pick<SourceQuestion, "text" | "options" | "marks">) => question.options >= 3 || question.marks !== null || asksWhat.test(question.text) || orders.test(question.text);
/** Steps such as "Record the reading" order something too, but nobody asks them in an exam. */
const asksStudy = (question: SourceQuestion) => question.options >= 3 || question.marks !== null || asksWhat.test(question.text) || studies.test(question.text);
const marksOf = (text: string) => { if (!/\dm(?:ar)?k|\d m(?:ar)?k/i.test(text)) return null; const all = [...text.matchAll(/(\d{1,2}(?:\.5)?)\s*(?:marks?|mks?)\b/gi)].map((found) => Number.parseFloat(found[1]!)); return all.length ? all.reduce((sum, value) => sum + value, 0) : null; };
const clean = (text: string) => text.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();

type Open = { number: number; part: string | null; lines: string[]; page: number | null };
type Draft = { paper: SourcePaper; /** The page says itself that it is an exam, a test or an exercise. */ told: boolean };
/** The papers and exercises in one source. Notes without any question give an empty list. */
export function papersIn(source: StudySource, schools: readonly Place[]): SourcePaper[] {
  const drafts: Draft[] = [], excerpts = cutText.test(source.text) || /\n(?:…|\.\.\.)\n/.test(source.text);
  const blank = (from?: SourcePaper): Draft => ({ paper: { source: source.number, name: source.name, kind: "paper", school: from?.school ?? null, course: from?.course ?? null, title: from?.title ?? null, session: null, semester: null, rule: null, heading: null, questions: [] }, told: false });
  let now = blank(), open: Open | null = null, last = 0, part: string | null = null, at: number | null = null, /** Nothing was asked since the last heading, so any number may begin. */ fresh = true, /** The lines of one heading follow each other. */ heading = false, /** Something is missing before this place. */ gap = false, /** The heading stood there once more: on top of the next page, or of the next paper. */ again = false, /** Below "ANSWERS" nothing is asked. */ key = false;
  const close = (cut = false) => {
    if (!open) return;
    // A printed solution is kept apart, so that nobody reads it before the question is tried.
    const all = clean(open.lines.join("\n")), shown = answered.exec(all), text = shown && shown.index > 12 ? all.slice(0, shown.index).trim() : all;
    if (text.replace(/[^\p{L}\d]/gu, "").length >= 8) now.paper.questions.push({ number: open.number, part: open.part, text, page: open.page, marks: marksOf(text), options: answersIn(text), answer: text === all ? null : all.slice(shown!.index + shown![0].length).trim().slice(0, 1_500) || null, whole: !cut });
    open = null;
  };
  const turn = (next: Draft) => { close(); if (now.paper.questions.length || now.told) drafts.push(now); now = next; last = 0; part = null; fresh = true; again = false; key = false; };
  for (const raw of source.text.split("\n")) for (const piece of unfold(raw.replace(/\s+/g, " ").trim())) {
    const line = piece.trim().replace(/^(?:#{1,6}\s+|\*\*|[>•▪●-]\s+(?=\d))/, "").replace(/\*\*(?=\s|$|[.:)])/g, "");
    if (!line) continue;
    const onPage = page.exec(line);
    if (onPage) { at = Number(onPage[1]); continue; }
    if (cutHere.test(line)) { close(true); gap = true; heading = false; continue; }
    if (line.length < 70 && noise.test(line)) continue;
    const size = count(line), first = line.charCodeAt(0), digit = first >= 48 && first <= 57 || first === 40, before: string | undefined = (open as Open | null)?.lines.at(-1), numberFirst = digit && (plain.test(line) || lettered.test(line)), big = size <= 45 && !numberFirst && loud(line);

    /* Which paper it is. */
    const like = !numberFirst && (big || size <= 18 && !(first >= 97 && first <= 122) && !/[,;?]$/.test(line) && ended(before));
    if (like && (headWord.test(line) || big && /^[A-Z][A-Z-]{1,11}\b/.test(line))) {
      const span = session.exec(line), half = semester.exec(line), code = big && size <= 45 || size <= 4 || /\bcourse\b/i.test(line) ? course.exec(line) : null, subject = code && !notCourse.test(code[1]!) ? code[1]! + " " + code[2]! : null;
      const isPaper = (big || size <= 9) && (paperWord.test(line) || Boolean(span && size <= 12)), isTest = !isPaper && (big || size <= 7) && testWord.test(line), isTask = !isPaper && size <= 9 && taskWord.test(line), about = /^(?:course (?:code|title)|time(?: allowed)?|duration|instructions?|session|level|department|faculty|programme|date)\b/i.test(line), school = big || size <= 10 ? schoolOf(line, schools) : null;
      if (isPaper || isTest || isTask || about || (subject || school || half) && (big || size <= 7)) {
        const value = span ? years(span) : null, term = half ? half[1]!.toLowerCase().replace("1st", "first").replace("2nd", "second") + " semester" : null, busy = now.paper.questions.length > 0 || open !== null;
        const other = busy && !heading && (Boolean(value && value !== now.paper.session) || Boolean(subject && now.paper.course && subject !== now.paper.course) || Boolean(term && now.paper.semester && term !== now.paper.semester) || Boolean(school && now.paper.school && school !== now.paper.school));
        // The same heading on top of every page says nothing new. A number one after it does.
        if (busy && !heading && !other) { if (big && size <= 14 || !open) { again = true; continue; } }
        else {
          if (other) turn(blank(now.paper)); else close();
          const paper = now.paper;
          if (value) paper.session ??= value;
          if (term) paper.semester ??= term;
          if (school) paper.school = school;
          if (subject && subject !== paper.course) { paper.course = subject; paper.title = null; }
          const title = /\btitle\s*[:–-]\s*(.{3,90}?)(?=\s+(?:time|duration|units?|date|course|level|session)\b|$)/i.exec(line)?.[1] ?? (code && subject && !paper.title ? /^\s*[:(–-]\s*([A-Za-z][^:()]{4,70})/.exec(line.slice(code.index + code[0].length))?.[1] : null);
          if (title) paper.title = title.replace(/[).\s]+$/, "").trim();
          if (isPaper) { now.told = true; paper.kind = "paper"; } else if ((isTest || isTask) && !now.told) { now.told = true; paper.kind = isTest ? "test" : "assignment"; }
          const rule = ruleWord.exec(line)?.[0];
          if (rule) paper.rule ??= rule.replace(/[\s.]+$/, "");
          if (rule || /^(?:time|duration)\b/i.test(line)) now.told = true;
          heading = true; fresh = true; gap = false; last = 0; key = false;
          continue;
        }
      }
    }
    const divided = big || size <= 14 ? section.exec(line) : null;
    if (divided) {
      close(); part = "Section " + divided[1]!.toUpperCase();
      const rule = ruleWord.exec(divided[2]!)?.[0];
      if (rule) { now.paper.rule ??= rule.replace(/[\s.]+$/, ""); now.told = true; }
      fresh = true; gap = false; heading = false; key = false; continue;
    }
    if (size <= 8 && keyWord.test(line) && now.paper.questions.length + (open ? 1 : 0) > 1) { close(); key = true; continue; }
    if (key && !(size <= 7 && exercise.test(line))) {
      // "1. C  2. A  3. B" belongs to the questions above.
      for (const [, number, letter] of line.matchAll(/(?<![\d.])(\d{1,3})\s*[.):-]?\s*\(?([A-Ea-e])\)?(?![\p{L}\d])/gu)) { const question = now.paper.questions.find((entry) => entry.number === Number(number) && entry.part === part && entry.options >= 3); if (question) question.answer ??= letter!.toUpperCase(); }
      continue;
    }
    const task = size <= 7 && !digit && ended(before) ? exercise.exec(line) : null;
    if (task) { if (now.paper.questions.length || open || now.told) turn(blank(now.paper)); now.paper.kind = "exercise"; now.paper.heading = task[1]!.replace(/\s+/g, " ").trim(); now.told = true; fresh = true; gap = false; last = 0; heading = false; continue; }
    const strong = first === 81 || first === 113 ? named.exec(line) : null, rule = !numberFirst && !open && size <= 24 ? ruleWord.exec(line)?.[0] : undefined;
    if (rule && !asksWhat.test(line) && !(strong && !compulsory.test(strong[4] ?? ""))) { now.paper.rule ??= rule.replace(/[\s.]+$/, ""); now.told = true; fresh = true; continue; }

    /* Where a question begins. */
    const parted = digit ? lettered.exec(line) : null, medium = digit && !parted ? plain.exec(line) : null, weak = digit && !parted && !medium ? bare.exec(line) : null, hit = strong ?? parted ?? medium ?? weak;
    if (hit) {
      const number = words[hit[1]!.toLowerCase()] ?? Number(hit[1]), letter = strong ? strong[2] ?? strong[3] : parted ? parted[2]!.replace(/[().]/g, "") : undefined, body = (strong ? strong[4] : parted ? parted[3] : hit[2]) ?? "", rest = letter ? "(" + letter + ") " + body : body;
      const starts = !body || /^[A-Z“"'(\[\d√∫∑$\\]/.test(body) || verbFirst.test(body) || asksWhat.test(body), follows = number === last + 1 && last > 0, jumps = number > last && number <= last + 3 && last > 0 && ended(before) && asks({ text: body, options: 0, marks: marksOf(body) });
      const begins = again && number === 1 && last > 1 || (fresh || gap) && (number === 1 || gap || last === 0 && !now.paper.questions.length);
      if (number >= 1 && starts && (strong ? !compulsory.test(body) && (number !== last || !open) : weak ? (follows || fresh && number === 1) && now.told : follows || jumps || begins)) {
        close();
        // After a gap a smaller number belongs to another paper whose heading is not in the excerpt. So does a page far away.
        const lately = now.paper.questions.at(-1);
        if (gap && lately && (number <= lately.number || at === null || lately.page === null || at - lately.page > 4)) turn(blank());
        else if (again && number === 1 && lately && lately.number > 1) { const told = now.told; turn(blank(now.paper)); now.told = told; }
        open = { number, part, lines: rest.trim() ? [rest.trim()] : [], page: at }; last = number; fresh = false; heading = false; gap = false; again = false;
        continue;
      }
    }
    heading = false;
    if (!open) continue;
    // Notes go on after the last exercise: a title, or a new page that starts a new thought.
    const current: Open = open;
    if (now.paper.kind === "exercise" && ended(before) && !/^\(?(?:[a-h]|[ivx]{1,4})[.)]/.test(line) && !/^[a-z]/.test(line) && (current.page !== at || size <= 8 && !/[.?!:;,]$/.test(line) && !verbFirst.test(line))) { turn(blank()); continue; }
    current.lines.push(line);
  }
  // The reader stops somewhere in a long document, so the last question of an excerpt may go on.
  if (open) close(excerpts && !ended((open as Open).lines.at(-1)));
  if (now.paper.questions.length || now.told) drafts.push(now);

  const label = source.name.replace(/\.\w{2,5}$/, "").replace(/[_+]+/g, " "), sheet = /past[\s-]*q|\bpqs?\b|\bexam|\butme\b/i.test(label), hinted = sheet || /\btest\b|questions?|assignment|tutorial/i.test(label);
  const papers = drafts.flatMap(({ paper, told }): SourcePaper[] => {
    const all = paper.questions, asking = all.filter(told || hinted ? asks : asksStudy);
    if (asking.length < (told ? 1 : 2) || asking.length / all.length < (told ? 0.4 : hinted ? 0.5 : 0.7)) return [];
    return [{ ...paper, kind: told ? paper.kind : sheet ? "paper" : "questions", questions: told ? all : asking }];
  });
  // What the file is called fills in what its pages do not say. A year only when there is one paper for it.
  const upper = label.toUpperCase(), code = course.exec(upper), span = session.exec(label), school = schoolOf(upper, schools);
  for (const paper of papers) {
    paper.school ??= school;
    if (code && !notCourse.test(code[1]!)) paper.course ??= code[1] + " " + code[2];
    if (span && papers.length === 1) paper.session ??= years(span);
    if (paper.title && loud(paper.title)) paper.title = paper.title.charAt(0) + paper.title.slice(1).toLowerCase();
    if (paper.rule) paper.rule = paper.rule.charAt(0).toUpperCase() + (loud(paper.rule) ? paper.rule.slice(1).toLowerCase() : paper.rule.slice(1));
  }
  return papers;
}
