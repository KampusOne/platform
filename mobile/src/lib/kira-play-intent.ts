type LearningCard = { id: string; kind: string; title: string; path: string };
type PlayChoice = { kind: "choose" } | { kind: "open"; id: string; title: string };
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const normalize = (text: string) => text.toLowerCase().trim().replace(/\s+/g, " ");

export function kiraPlayIntent(input: string, cards: readonly LearningCard[]): PlayChoice | undefined {
  if (input.length > 140 || /\b(?:don't|don’t|do not|never|instead|how|why|example|if)\b/i.test(input)) return;
  const match = /^(?:(?:hey )?kira[ ,]+|abeg[ ,]+|please )*(?:play|watch|listen to)\s+(?:me\s+)?(.+?)\s*(?:please|abeg)?[.!?]*$/i.exec(input.trim());
  if (!match) return;
  // Take IDs only from the latest visible app results, never from student/model text or external links.
  const options = cards.filter(card => card.kind === "material" && idPattern.test(card.id) &&
    card.path === "/learning-preview?id=" + card.id);
  const target = normalize(match[1]!);
  const order = /^(?:the )?(first|second|third|[1-3])(?: (?:one|tutorial|lesson|video|audiobook|course))?$/.exec(target)?.[1];
  const index = order ? (["first", "second", "third"].includes(order)
    ? ["first", "second", "third"].indexOf(order) : Number(order)-1) : -1;
  const named = options.filter(card=>normalize(card.title) === target);
  const choice = order ? options[index] : named.length === 1 ? named[0] :
    options.length === 1 && /^(?:it|this|that)(?: (?:one|tutorial|lesson|video|audiobook|course))?$/.test(target) ? options[0] : undefined;
  // Do not intercept a fresh named search. Short follow-ups should clarify rather than guess.
  if (!choice) return order || /^(?:it|this|that)(?: (?:one|tutorial|lesson|video|audiobook|course))?$/.test(target) || named.length > 1
    ? { kind: "choose" } : undefined;
  return { kind: "open", id: choice.id, title: choice.title };
}

// A route opened from an external link must not be able to start playback.
let ticket: { owner: string; id: string; token: string; expires: number } | undefined;
export function issueKiraPlayback(owner: string, id: string, token: string, now = Date.now()) {
  if (!owner || !idPattern.test(id) || !idPattern.test(token)) return;
  ticket = { owner, id, token, expires: now + 30_000 };
  return token;
}
export function consumeKiraPlayback(owner: string, id: string, token: string, now = Date.now()) {
  if (!ticket || ticket.token !== token || ticket.owner !== owner || ticket.id !== id) return false;
  const fresh = now < ticket.expires;
  ticket = undefined;
  return fresh;
}
