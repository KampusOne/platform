import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { database } from "../lib/database";
import { newsletterSchools } from "../routes/newsletter";
import type { Bindings } from "../types";
import { findSchool, optional, text, tool, type Tool, type Turn } from "./tools";

/** What the newsletter account posted lately, one line for each story however many schools it went to. */
export type Posted = { id: string; headline: string; body: string; at: string };
export async function postedLately(env: Bindings, school: string | null = null, hours = 36): Promise<{ account: string; stories: Posted[] }> {
  const { publisher } = await newsletterSchools(env, null);
  const rows = (await database(env).execute<Posted>(sql`select id,headline,body,at::text from (
      select distinct on (title) id,title headline,body,published_at at from public.feed_posts where author_user_id=${publisher}::uuid and status::text in ('PUBLISHED','CORRECTED') and coalesce(title,'')<>'' and (${school}::uuid is null or university_id is null or university_id=${school}::uuid) and published_at>now()-make_interval(hours=>${hours}) order by title,published_at desc) x order by at desc limit 10`)).rows;
  return { account: publisher, stories: rows.map((row) => ({ ...row, headline: row.headline.replace(/\s+/g, " ").trim(), body: (row.body.startsWith(row.headline) ? row.body.slice(row.headline.length) : row.body).trim() })) };
}
/** For Noah's memory: without it "the one you posted on the newsletter account" means nothing to him. */
export const postedText = (stories: Posted[]) => stories.length ? "What went out on the KampusOne newsletter account lately (prepare_headlines_email puts these into people's inbox):\n" + stories.slice(0, 6).map((story) => "- “" + story.headline + "”, https://kampusone.app/s/post/" + story.id).join("\n") : "";

const shorter = (body: string) => { const clean = body.replace(/\n{2,}/g, "\n").trim(); if (clean.length <= 520) return clean; const cut = clean.slice(0, 520), end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n")); return end > 200 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + "…"; };
/** The words of the email. The look, the banner and the button come from the email itself. */
export function headlinesEmail(stories: Posted[], title: string | undefined, account: string) {
  return {
    subject: title ?? "Campus headlines for today",
    body: `Hi {name},\n\n${stories.length === 1 ? "Here is the campus story of the day." : `Here are the ${stories.length} campus stories of the day.`}\n\n` + stories.map((story) => `## ${story.headline}\n${shorter(story.body)}\n[Read it in the app](https://kampusone.app/s/post/${story.id})`).join("\n\n"),
    kind: "NEWS" as const, look: "news" as const, banner: "news" as const, button_label: "Open the newsletter", button_url: "https://kampusone.app/s/profile/" + account,
  };
}
export async function prepareHeadlines(turn: Turn, value: { title?: string | undefined; school?: string | undefined }, prepareEmail: (turn: Turn, input: unknown) => Promise<unknown>) {
  const target = value.school && !/^all\b/i.test(value.school) ? await findSchool(turn, value.school) : null, { account, stories } = await postedLately(turn.env, target?.id ?? null);
  if (!stories.length) return { error: "Nothing went out on the newsletter account" + (target ? " for " + target.name : "") + " since yesterday. Post a story first, for example with “post all” from the newsroom, and then I put it into an email." };
  const result = await prepareEmail(turn, { ...headlinesEmail(stories.slice(0, 8), value.title, account), school: value.school ?? "ALL" }) as Record<string, unknown>;
  return { ...result, stories: stories.slice(0, 8).map((story) => story.headline), button: "Opens the newsletter page in the app" };
}
/** `prepare_email` lives in another drawer, so it is handed in. */
export const headlineTools = (prepareEmail: (turn: Turn, input: unknown) => Promise<unknown>): Tool[] => [
  tool("prepare_headlines_email", "Prepare an email with what the KampusOne newsletter account posted since yesterday: every headline, its words, a link to the post, and a button to the newsletter page in the app. Use it whenever he wants the news, the headlines or the newsletter posts sent to people by email. It needs no search and no text from him.", { title: text("The subject line, when he gave one"), school: text("School name, or ALL for everyone") }, [],
    z.object({ title: z.string().trim().min(3).max(160).nullish().transform((given) => given || undefined), school: optional }), (turn, value) => prepareHeadlines(turn, value, prepareEmail)),
];
