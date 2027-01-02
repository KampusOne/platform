import { z } from "@kampusone/contracts";
import { tool, type Tool } from "./tools";

/**
 * Noah has more than fifty tools. A few are always on his desk. The others lie in drawers that open when the
 * talk is about them, so he reads less, chooses better and the free allowance lasts longer.
 */
const always = new Set(["business_report", "work_waiting", "customer_record", "open_link", "take_down", "put_back", "check_action", "my_list", "remind_me", "open_tools"]);
export const drawers = {
  numbers: { holds: "counting, ranking and comparing anything with your own query, and finding people", words: /how many|how much|number of|\bcount|\bmost|\btop\b|\bbest|\bleast|average|\brank|\blist\b|\bwhich|\bwho\b|compare|between|\bsince|percent|trend|chart|graph|\bdata|level|depart|facult|\bsell|\bbuy|\bbought|\border|wallet|payout|refund|joined|sign.?(?:up|ed|in)|log(?:ged|s)?.?(?:in|on)|active|online|school|streak|kira|\buser|student|person|people|name|@/i, tools: ["who_was_active", "look_up_data", "find_people"] },
  accounts: { holds: "who lacks a timetable, school or picture", words: /time ?table|set.?up|\bprofiles?\b|onboard|incomplete/i, tools: ["who_is_set_up", "find_people"] },
  messages: { holds: "emails, notices to people, support requests and appeals", words: /e-?mail|\bmail|notice|notif|messag|\btell\b(?! me\b| us\b)|inform|announce|support|appeal|complain|repl(?:y|ied)|follow.?up|remind|newsletter|subject line|resend|cancel/i, tools: ["prepare_email", "prepare_headlines_email", "prepare_notice", "cancel_prepared", "my_reminders", "support_inbox", "read_support", "reply_to_support", "reply_to_email"] },
  news: { holds: "campus news, who sees it, and the newsletter account", words: /\bnews|newsletter|headline|\bstory|\bstories|trend|asuu|strike|publish|post (?:about|on|this)|article|blog/i, tools: ["newsroom", "prepare_headlines_email", "post_news", "skip_news", "edit_news", "change_news_readers", "look_for_news", "campus_news", "read_story", "prepare_news_post", "trending_now"] },
  people: { holds: "tags on people, badges, suspending or banning", words: /\btag|\blabel|ambassador|\bvip\b|segment|badge|verif|\bban|suspend|restrict|punish/i, tools: ["tag_people", "people_with_tag", "set_badge", "prepare_restriction", "find_people"] },
  content: { holds: "finding, checking and removing posts and other content, pictures, groups, reach and Trending", words: /\bpost|content|take.{0,12}down|remov|delet|put.{0,12}back|restore|report|flag|review|inappropriate|insult|nud|group|\bchat|communit|study|boost|reach|trend|algorithm|views|likes|video|picture|photo|image|product|tutorial|material/i, tools: ["find_content", "content_to_review", "scan_content", "look_at_picture", "prepare_takedown", "prepare_restore", "find_groups", "group_members", "trending_now", "change_reach"] },
  drawing: { holds: "drawing a new picture for him", words: /\bdraw|\bsketch|\bpaint|illustrat|\b(?:image|picture|photo|flyer|poster|banner|artwork|wallpaper|background)s?\b/i, tools: ["draw_picture"] },
  staff: { holds: "who may open the dashboard, new logins, and turning parts of the app on or off", words: /staff|admin|access|log.?in|permission|role|\bcmo|\bceo|manager|co-?founder|switch|turn (?:on|off)|disable|enable|restrict|feature/i, tools: ["show_access", "prepare_staff_access", "prepare_staff_account", "prepare_app_switch"] },
  system: { holds: "storage, system health, whether pictures and the voice work, repairs, the app's code and what Kira and you were taught", words: /storage|space|bucket|system|health|\bocr|scann|\bvoice|aloud|slow|crash|error|\bbug|\bfix|repair|\bcode|broken|not work|fail|\bjob|server|database|taught|teach|remember|lesson|guid(?:e)?lines|instructions|writing rules|saved guidance|from now on|always|never|wrong|should (?:say|know)/i, tools: ["storage_report", "system_health", "run_repair", "work_on_code", "teach", "what_we_taught"] },
} as const;
export type Drawer = keyof typeof drawers;
export const drawerNames = Object.keys(drawers) as [Drawer, ...Drawer[]];

/** Opens the drawers that the talk is about. */
export function choose(talk: string, signs: { about?: boolean; link?: boolean } = {}): Drawer[] {
  const open = drawerNames.filter((name) => drawers[name].words.test(talk) || (signs.about && name === "messages") || (signs.link && name === "content"));
  return open;
}
/** The tools in front of him, the nearest to the question first: a small model gets as many of them as it can hold. */
export function menu(all: Tool[], open: Set<string>, question = "", used: string[] = []) {
  const near = new Set<string>([...used, ...(question ? choose(question).flatMap((name) => [...drawers[name].tools]) : [])]), wanted = new Set<string>([...always, ...drawerNames.filter((name) => open.has(name)).flatMap((name) => [...drawers[name].tools])]);
  // The way to every other tool is the last one to go.
  const rank = (name: string) => (name === "open_tools" ? 0 : near.has(name) ? 1 : always.has(name) ? 2 : 3);
  // For a link he pasted there is the quick way. The slow one, with a card to confirm, only confuses.
  if (/kampusone\.app\/s\//i.test(question)) { wanted.delete("prepare_takedown"); wanted.delete("prepare_restore"); }
  return all.filter((entry) => wanted.has(entry.spec.function.name)).sort((a, b) => rank(a.spec.function.name) - rank(b.spec.function.name));
}
export const openTools = tool("open_tools", "Open more tools when the one you need is not here. " + drawerNames.map((name) => name + ": " + drawers[name].holds + ".").join(" "), { drawers: { type: "array", items: { type: "string", enum: drawerNames }, minItems: 1 } }, ["drawers"], z.object({ drawers: z.array(z.enum(drawerNames)).min(1).max(8) }), async (turn, value) => {
  value.drawers.forEach((name) => turn.sets?.add(name));
  return { open: value.drawers.map((name) => name + ": " + drawers[name].tools.join(", ")), next: "Use them now." };
});
