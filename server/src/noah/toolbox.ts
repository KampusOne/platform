import { z } from "@kampusone/contracts";
import { tool, type Tool } from "./tools";

/**
 * Noah has more than fifty tools. A few are always on his desk. The others lie in drawers that open when the
 * talk is about them, so he reads less, chooses better and costs less.
 */
const always = new Set(["business_report", "look_up_data", "work_waiting", "find_people", "customer_record", "open_link", "take_down", "put_back", "check_action", "remind_me", "teach", "open_tools"]);
export const drawers = {
  messages: { holds: "emails, notices to people, support requests and appeals", words: /e-?mail|\bmail|notice|notif|messag|\btell\b|inform|announce|support|appeal|complain|repl(?:y|ied)|follow.?up|remind|newsletter|subject line|resend|cancel/i, tools: ["prepare_email", "prepare_notice", "cancel_prepared", "my_reminders", "support_inbox", "read_support", "reply_to_support", "reply_to_email"] },
  news: { holds: "campus news and the newsletter account", words: /\bnews|newsletter|headline|\bstory|\bstories|trend|asuu|strike|publish|post (?:about|on|this)|article|blog/i, tools: ["newsroom", "post_news", "skip_news", "edit_news", "look_for_news", "campus_news", "read_story", "prepare_news_post", "trending_now"] },
  content: { holds: "finding, checking and removing posts and other content, groups, badges, reach and Trending, suspending people", words: /\bpost|content|take.{0,12}down|remov|delet|put.{0,12}back|restore|report|flag|review|inappropriate|insult|nud|group|\bchat|communit|study|badge|verif|boost|reach|trend|algorithm|\bban|suspend|restrict|views|likes|video|product|tutorial|material/i, tools: ["find_content", "content_to_review", "scan_content", "prepare_takedown", "prepare_restore", "find_groups", "group_members", "trending_now", "change_reach", "set_badge", "prepare_restriction"] },
  staff: { holds: "who may open the dashboard, new logins, and turning parts of the app on or off", words: /staff|admin|access|log.?in|permission|role|\bcmo|\bceo|manager|co-?founder|switch|turn (?:on|off)|disable|enable|restrict|feature/i, tools: ["show_access", "prepare_staff_access", "prepare_staff_account", "prepare_app_switch", "prepare_restriction"] },
  system: { holds: "storage, system health, repairs, the app's code and what Kira and you were taught", words: /storage|space|bucket|system|health|slow|crash|error|\bbug|\bfix|repair|\bcode|broken|not work|fail|job|server|database|taught|remember|from now on|kira/i, tools: ["storage_report", "system_health", "run_repair", "work_on_code", "what_we_taught"] },
} as const;
export type Drawer = keyof typeof drawers;
export const drawerNames = Object.keys(drawers) as [Drawer, ...Drawer[]];

/** Opens the drawers that the talk is about. */
export function choose(talk: string, signs: { about?: boolean; link?: boolean } = {}): Drawer[] {
  const open = drawerNames.filter((name) => drawers[name].words.test(talk) || (signs.about && name === "messages") || (signs.link && name === "content"));
  return open;
}
export function menu(all: Tool[], open: Set<string>) {
  const wanted = new Set<string>([...always, ...drawerNames.filter((name) => open.has(name)).flatMap((name) => [...drawers[name].tools])]);
  return all.filter((entry) => wanted.has(entry.spec.function.name));
}
export const openTools = tool("open_tools", "Open more tools when the one you need is not here. " + drawerNames.map((name) => name + ": " + drawers[name].holds + ".").join(" "), { drawers: { type: "array", items: { type: "string", enum: drawerNames }, minItems: 1 } }, ["drawers"], z.object({ drawers: z.array(z.enum(drawerNames)).min(1).max(5) }), async (turn, value) => {
  value.drawers.forEach((name) => turn.sets?.add(name));
  return { open: value.drawers.map((name) => name + ": " + drawers[name].tools.join(", ")), next: "Use them now." };
});
