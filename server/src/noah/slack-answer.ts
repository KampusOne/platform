import type { Answer } from "./agent";
import { actionBlocks, chartBlock, type Block } from "./slack";

/** Slack has its own marks for bold text, lists and links. */
export const toSlack = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\*\*([^*\n]+)\*\*/g, "*$1*").replace(/^#{1,4}\s+(.+)$/gm, "*$1*").replace(/^\s*[-*]\s+/gm, "• ").replace(/\[([^\]\n]+)\]\((https:\/\/[^)\s]+)\)/g, "<$2|$1>");
export function answerBlocks(answer: Answer): Block[] {
  const parts = toSlack(answer.text).match(/[\s\S]{1,2800}(?:\n|$)|[\s\S]{1,2800}/g) ?? [];
  return [
    ...parts.slice(0, 5).map((part) => ({ type: "section", text: { type: "mrkdwn", text: part.trim() || " " } })),
    ...answer.charts.flatMap((chart) => { const block = chartBlock(chart); return block ? [block] : []; }),
    ...(answer.sources.length ? [{ type: "context", elements: [{ type: "mrkdwn", text: ("Sources: " + answer.sources.slice(0, 6).map((source) => "<" + source.url.replace(/[<>|]/g, "") + "|" + source.title.replace(/[<>|&]/g, " ").slice(0, 90) + ">").join("  ·  ")).slice(0, 2900) }] }] : []),
    ...answer.actions.flatMap((action) => [{ type: "divider" }, ...actionBlocks(action)]),
  ];
}
