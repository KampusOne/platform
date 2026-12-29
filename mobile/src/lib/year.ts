import { api } from "./api";

export type Year = {
  year: number; activeDays: number; longestRun: { days: number; from: string; to: string } | null; minutes: number; busiestHour: number | null; busiestMonth: number | null;
  posts: number; viewers: number; campusViewers: number; likesReceived: number; commentsReceived: number; bestPost: { id: string; title: string; likes: number; views: number } | null;
  postsSeen: number; favourite: { id: string; name: string; username: string | null; photo: string | null; times: number } | null; questions: number; quizzes: number; audioLessons: number;
  topics: { name: string; questions: number }[]; lessonsWatched: number; newFollowers: number; orders: number; foundPadi: boolean; joined: string | null;
};
export type YearAnswer = { year: number; open: boolean; off: boolean; opened?: boolean; summary: Year | null; title?: string; why?: string };
export type YearPage = { key: string; tone: "clay" | "leaf" | "dusk" | "gold" | "plum" | "night"; before: string; figure?: string | undefined; after?: string | undefined; note?: string | undefined; person?: Year["favourite"] | undefined; bars?: { name: string; value: number }[] | undefined; quote?: string | undefined; quoteOf?: string | undefined; card?: boolean };

/** Today offers the summary from the middle of December until the end of January. The clock is Nigerian. */
export function yearSeason(now = Date.now()): number | null {
  const clock = new Date(now + 3_600_000), month = clock.getUTCMonth(), year = clock.getUTCFullYear();
  return month === 11 && clock.getUTCDate() >= 15 ? year : month === 0 ? year - 1 : null;
}
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const count = (value: number, one: string, many = one + "s") => value.toLocaleString("en-NG") + " " + (value === 1 ? one : many);
export const clockHour = (hour: number) => (hour % 12 || 12) + (hour < 12 ? " AM" : " PM");
const day = (value: string) => { const [, month, date] = value.split("-"); return Number(date) + " " + months[Number(month) - 1]; };

/** Only pages that have something to tell. A quiet year gets a short summary, never a row of zeros. */
export function yearPages(answer: YearAnswer, name: string): YearPage[] {
  const year = answer.summary;
  if (!year) return [];
  const pages: YearPage[] = [{ key: "start", tone: "clay", before: name ? name + ", this was" : "This was", figure: String(year.year), after: "on Campus One", note: year.joined ? "You joined on " + day(year.joined) + "." : undefined }];
  if (year.activeDays > 1) pages.push({ key: "days", tone: "leaf", before: "You were here on", figure: year.activeDays.toLocaleString("en-NG"), after: "days", note: year.longestRun && year.longestRun.days > 2 ? "Your longest run was " + count(year.longestRun.days, "day") + ", from " + day(year.longestRun.from) + " to " + day(year.longestRun.to) + "." : undefined });
  if (year.minutes >= 30) pages.push({ key: "time", tone: "dusk", before: "You spent", figure: year.minutes >= 180 ? Math.round(year.minutes / 60).toLocaleString("en-NG") : year.minutes.toLocaleString("en-NG"), after: year.minutes >= 180 ? "hours in the app" : "minutes in the app", note: [year.busiestHour === null ? "" : "Mostly around " + clockHour(year.busiestHour) + ".", year.busiestMonth ? months[year.busiestMonth - 1] + " was your busiest month." : ""].filter(Boolean).join(" ") || undefined });
  if (year.questions > 0) pages.push({ key: "kira", tone: "plum", before: "You asked Kira", figure: year.questions.toLocaleString("en-NG"), after: year.questions === 1 ? "question" : "questions", note: [year.quizzes ? count(year.quizzes, "quiz", "quizzes") : "", year.audioLessons ? count(year.audioLessons, "audio lesson") : ""].filter(Boolean).join(" and ") || undefined, bars: year.topics.length > 1 ? year.topics.map((topic) => ({ name: topic.name, value: topic.questions })) : undefined });
  if (year.posts > 0) { const share = year.campusViewers > 0 ? Math.min(100, Math.round(year.viewers / year.campusViewers * 100)) : 0; pages.push({ key: "posts", tone: "gold", before: "You posted " + count(year.posts, "time") + ", and", figure: year.viewers.toLocaleString("en-NG"), after: year.viewers === 1 ? "person saw it" : "people saw it", note: [share >= 5 ? "That is " + share + "% of everybody who opened the feed." : "", year.likesReceived ? count(year.likesReceived, "like") + " came back." : ""].filter(Boolean).join(" ") || undefined, quoteOf: "Your most liked post", quote: year.bestPost && year.bestPost.likes > 0 ? year.bestPost.title : undefined }); }
  if (year.favourite && year.favourite.times > 2) pages.push({ key: "favourite", tone: "clay", before: "You kept coming back to", person: year.favourite, note: "You liked or answered " + count(year.favourite.times, "of their posts", "of their posts") + "." });
  else if (year.postsSeen > 10) pages.push({ key: "seen", tone: "clay", before: "You read", figure: year.postsSeen.toLocaleString("en-NG"), after: "posts from your campus" });
  const more = [year.lessonsWatched ? "watched " + count(year.lessonsWatched, "tutorial") : "", year.newFollowers ? "gained " + count(year.newFollowers, "follower") : "", year.orders ? "got " + count(year.orders, "order") + " from campus shops" : "", year.foundPadi ? "found your Padi" : ""].filter(Boolean);
  if (more.length) pages.push({ key: "more", tone: "leaf", before: "You also", quote: more.length > 1 ? more.slice(0, -1).join(", ") + " and " + more.at(-1) + "." : more[0] + "." });
  if (answer.title) pages.push({ key: "title", tone: "night", before: "All in all, you are", figure: answer.title, note: answer.why });
  pages.push({ key: "card", tone: "leaf", before: "Your year in one picture", card: true });
  return pages;
}
export const readYear = () => api<YearAnswer>("/v1/account/year", { timeoutMs: 20_000 });
export const chooseYear = (off: boolean) => api<{ off: boolean }>("/v1/account/year", { method: "PUT", body: JSON.stringify({ off }) });
export const yearPicture = () => api<{ mediaId: string }>("/v1/account/year/card", { method: "POST", body: "{}", timeoutMs: 35_000 });
