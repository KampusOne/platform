import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { resolveAdminScope } from "../lib/admin-access";
import { database } from "../lib/database";
import { changeStory, listStories, moveStory, newsroomState, postStories, readersOf, skipStories, startNews, type StoryRow } from "./newsroom";
import { headlineTools } from "./headlines";
import { similar } from "./acts";
import { readersNamed, text, tool, tools, type Tool, type Turn } from "./tools";

/** The stories as the owner sees them now, with the numbers he uses. */
async function room(turn: Turn) {
  if ((await resolveAdminScope(turn.env, turn.staff, undefined, "content.manage")) !== null) throw new Error("The newsroom is for the owner.");
  const [stories, { settings, state }, schools] = await Promise.all([listStories(turn.env), newsroomState(turn.env), database(turn.env).execute<{ id: string; name: string }>(sql`select id,name from public.universities where deleted_at is null`)]);
  return { stories, settings, state, schools: schools.rows, names: new Map(schools.rows.map((school) => [school.id, school])) };
}
const line = (story: StoryRow, index: number, names: Map<string, { id: string; name: string }>) => ({ number: index + 1, headline: story.headline, text: story.body, for: readersOf(story, names), source: story.source, picture: story.image_url ? (story.picture.kind === "PHOTO" ? "photo of the school" : "drawn") : "none", weight: story.weight });
const who = '"all", school names or short names, or a group: a state such as "Edo State", a region such as "South West", "federal universities", "private universities in Ogun State"';
/** The schools behind his words. */
async function target(turn: Turn, words: string) {
  const found = await readersNamed(turn, [words]);
  return found.everyone ? { reach: "EVERYONE" as const, schools: [] } : { reach: "SCHOOLS" as const, schools: found.schools.map((entry) => entry.id), ...(found.group ? { group: found.name } : {}) };
}
const numbers = { type: "array", items: { type: "integer", minimum: 1, maximum: 40 }, minItems: 1, description: "The numbers from newsroom" };
const list = z.object({ numbers: z.array(z.coerce.number().int().min(1).max(40)).min(1).max(12) }).passthrough();
/** Posting is public, so the owner's own words of this moment must ask for it. */
const saysPost = (words: string) => /\b(?:post|publish|share|send|push|go ahead|approve|release|put (?:it|them|that|those|this) (?:up|out|live)|yes|okay|ok|do it)\b/i.test(words) && !/\b(?:don'?t|do not|never|stop) (?:post|publish|send|share)/i.test(words);

export const newsTools: Tool[] = [
  tool("newsroom", "The campus stories that Noah found, wrote and gave a picture, waiting for the owner. Each has a number.", {}, [], z.object({}).passthrough(), async (turn) => {
    const { stories, settings, state, names } = await room(turn);
    for (const story of stories) turn.sources.push({ title: story.source + ": " + story.source_title, url: story.source_url });
    return { waiting: stories.map((story, index) => line(story, index, names)), lastLook: state.at ?? "not yet", ...(state.problem ? { problem: state.problem } : {}), looksEveryDayAt: settings.on ? settings.hours.map((hour) => hour + ":00") : "off", postsByHimself: settings.auto, next: stories.length ? "Show the list with numbers. He can say which to post, skip or change." : "Offer to look now with look_for_news." };
  }),
  tool("post_news", "Post stories from newsroom through the newsletter account, when the owner says so now, such as \"post 1 and 3\" or \"post all\".", { numbers }, ["numbers"], list, async (turn, value) => {
    const { stories, names } = await room(turn), chosen = value.numbers.map((number) => stories[number - 1]).filter((story): story is StoryRow => Boolean(story));
    if (!chosen.length) return { error: "Those numbers are not in the list. Call newsroom again.", waiting: stories.map((story, index) => index + 1 + ". " + story.headline) };
    if (!saysPost(turn.question)) return { error: "He did not ask to post now. Show him these stories and ask.", stories: chosen.map((story) => line(story, stories.indexOf(story), names)) };
    const result = await postStories(turn.env, turn.staff.id, chosen.map((story) => story.id));
    return { posted: result.done.map((item) => ({ headline: item.headline, for: item.readers, posts: item.posts, ...(item.empty ? { nobodyThereYet: true } : {}) })), tellTheOwner: "Name each story that is live and who sees it. Where nobody has joined yet, say so and that “show it to everyone” opens it." };
  }),
  tool("skip_news", "Drop stories from newsroom that the owner does not want.", { numbers }, ["numbers"], list, async (turn, value) => {
    const { stories } = await room(turn), chosen = value.numbers.map((number) => stories[number - 1]).filter((story): story is StoryRow => Boolean(story));
    return { skipped: await skipStories(turn.env, turn.staff.id, chosen.map((story) => story.id)), note: "The numbers of the others may have changed. Call newsroom before you use a number again." };
  }),
  tool("edit_news", "Change the headline, the words, or who sees a story from newsroom. The picture is drawn again when needed.", { number: { type: "integer", minimum: 1, maximum: 40 }, headline: text("The new headline"), body: text("The new text"), readers: text(who), trending: { type: "boolean", description: "Hold it in Trending for a day" } }, ["number"],
    z.object({ number: z.coerce.number().int().min(1).max(40), headline: z.string().trim().min(3).max(180).nullish(), body: z.string().trim().min(3).max(2600).nullish(), readers: z.string().trim().max(400).nullish(), trending: z.boolean().nullish() }), async (turn, value) => {
      const { stories, names } = await room(turn), story = stories[value.number - 1];
      if (!story) return { error: "That number is not in the list." };
      const next = await changeStory(turn.env, story.id, { headline: value.headline ?? undefined, body: value.body ?? undefined, trend: value.trending ?? undefined, ...(value.readers ? await target(turn, value.readers) : {}) });
      return { changed: true, story: line(next, value.number - 1, names) };
    }),
  tool("change_news_readers", "Change who sees a campus story that is posted already.", { story: text('Words of its headline, or "last" for the newest one'), readers: text(who) }, ["story", "readers"], z.object({ story: z.string().trim().min(2).max(200), readers: z.string().trim().min(2).max(400) }).passthrough(), async (turn, value) => {
    await room(turn);
    const posted = await listStories(turn.env, "POSTED", 30), last = /^(?:the )?(?:last|latest|newest|it|this|that)(?: (?:one|story|post))?$/i.test(value.story), near = posted.map((story) => ({ story, score: similar(story.headline, value.story) })).sort((a, b) => b.score - a.score);
    const story = last ? posted[0] : near[0] && near[0].score >= 0.5 && near[0].score > (near[1]?.score ?? 0) ? near[0].story : undefined;
    if (!story) return { error: "Which story does he mean?", posted: posted.slice(0, 8).map((item) => item.headline) };
    const moved = await moveStory(turn.env, turn.staff.id, story.id, await target(turn, value.readers));
    return { changed: moved.headline, for: moved.readers, ...(moved.empty ? { nobodyThereYet: true } : {}) };
  }),
  tool("look_for_news", "Send Noah through the news sources now. The new stories arrive in newsroom in one to three minutes, with an alert.", { topic: text("Only when he names one, such as NELFUND") }, [], z.object({ topic: z.string().trim().min(3).max(120).nullish() }).passthrough(), async (turn, value) => {
    await room(turn);
    const started = await startNews(turn.env, { by: turn.staff.id, query: value.topic ?? null });
    return started === "busy" ? { note: "You are looking already. The result comes in about a minute." } : { started: true, tellTheOwner: "Say that you are reading the newspapers now, and that he gets the result here in about a minute, also when nothing is new." };
  }),
  ...headlineTools((turn, input) => tools.find((entry) => entry.spec.function.name === "prepare_email")!.run(turn, input)),
];
