/**
 * The free places that help out hold 8,000 tokens a minute, question and answer together. A long chat with many tools passes
 * that, and a place that cannot hold a request is as good as closed. These functions make it fit, for Noah and for Kira.
 */
type Message = { role: string; content?: unknown; name?: string | undefined; tool_calls?: unknown };
type Tool = { function: { name: string; description?: string | undefined; parameters?: unknown } };

/** Characters for one token, on the careful side: tool descriptions are JSON, which is dense. */
export const tokensOf = (messages: readonly unknown[], tools: readonly unknown[]) => Math.ceil((JSON.stringify(messages).length + (tools.length ? JSON.stringify(tools).length : 0)) / 3.6);
const lastQuestion = (list: readonly Message[]) => list.reduce((last, message, index) => (message.role === "user" && !message.name ? index : last), 0);

/**
 * First the oldest talk goes, then long results are cut. The instructions, the question and what was looked up for it
 * always stay. Null when it cannot fit.
 */
export function fit<M extends Message>(messages: M[], tools: readonly Tool[], budget: number): M[] | null {
  if (tokensOf(messages, tools) <= budget) return messages;
  const list = messages.map((message) => ({ ...message })), over = () => tokensOf(list, tools) > budget;
  while (over() && lastQuestion(list) > 1) list.splice(1, 1);
  for (const most of [6000, 3000, 1500, 700]) {
    if (!over()) break;
    for (const message of list) if (message.role === "tool" && typeof message.content === "string" && message.content.length > most) message.content = message.content.slice(0, most - 16) + "… (shortened)";
  }
  return over() ? null : list;
}
/** A tool in few words: what it does in one sentence, and its fields without their long explanations. */
export function brief<T extends Tool>(tool: T): T {
  const plainer = (value: unknown, depth = 0): unknown => (Array.isArray(value) ? value : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key, entry]) => !(key === "description" && typeof entry === "string" && depth > 1 && entry.length > 60)).map(([key, entry]) => [key, plainer(entry, depth + 1)])) : value);
  const said = tool.function.description ?? "", end = said.search(/[.:] [A-Z]/);
  return { ...tool, function: { ...tool.function, description: end > 20 ? said.slice(0, end + 1) : said.slice(0, 200), parameters: plainer(tool.function.parameters) } };
}
/**
 * Makes a request fit into a small place. The last exchange stays, because "it" and "this" mean something in it. `least` is how
 * many tools stay at any price: Noah's come sorted by how near they are to the question and open_tools brings the far ones back,
 * Kira needs all of hers.
 */
export function shape<M extends Message, T extends Tool>(messages: M[], tools: T[], budget: number, least = 8): { messages: M[]; tools: T[] } | null {
  if (tokensOf(messages, tools) <= budget) return { messages, tools };
  let list = messages, set = tools;
  while (tokensOf(list, set) > budget && lastQuestion(list) > 5) list = [list[0]!, ...list.slice(2)];
  if (tokensOf(list, set) > budget) set = set.map(brief);
  while (tokensOf(list, set) > budget && set.length > least) set = set.slice(0, -1);
  const rest = fit(list, set, budget);
  return rest && { messages: rest, tools: set };
}
