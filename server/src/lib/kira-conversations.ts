/** Titles for the history list. Notebook scaffolding and links are removed first. */
export type ConversationRow = { id: string; mode: string; created_at: string; turn_count: number; source_name: string | null; excerpts: string[] };
function excerpt(prompt: string) {
  return prompt
    .split(/\n(?:Answer only from the selected notebook sources|My starting point is not a factual source|Earlier discussion for context only)/i, 1)[0]!
    .replace(/https?:\/\/\S+/gi, "link").replace(/[*#_]+/g, " ").replace(/\s+/g, " ").trim();
}
const greeting = /^(?:(?:h+i+|h+e+y+|hello|wassup|how far|how are you|nothing|good (?:morning|afternoon|evening)|thanks?(?: you)?|okay|yes|no|ok|sharp|please|go on|continue)(?: kira)?[.!?, ]*)$/i;
function short(value: string, limit: number) {
  const characters = Array.from(value);
  return characters.length <= limit ? value : characters.slice(0, limit - 1).join("").trimEnd() + "…";
}
export function conversationCard(row: ConversationRow) {
  const prompts = [...new Set(row.excerpts.map(excerpt).filter((text) => /[\p{L}\p{N}]/u.test(text)))];
  const useful = prompts.filter((text) => !greeting.test(text));
  const first = useful[0] || row.source_name || prompts[0] || "Conversation";
  const title = first.replace(/^(?:(?:hey |hi )?kira[, ]+|please |abeg |(?:can|could|would) you (?:please )?)+/i, "").trim() || first;
  const rest = useful.slice(1), summary = [...new Set([rest[0], rest.at(-1)])].filter(Boolean).join(" · ");
  return {
    id: row.id, mode: row.mode, created_at: row.created_at, turn_count: row.turn_count,
    title: short(title.charAt(0).toUpperCase() + title.slice(1), 70),
    summary: short(summary || (row.source_name !== first ? row.source_name : "") || "", 134),
    source_name: row.source_name,
  };
}
