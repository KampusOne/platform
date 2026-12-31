export const metrics = {
  views: "Post views", posts: "Published posts", likes: "Likes", replies: "Comments",
  reposts: "Reposts", watch: "Course watch time", kira: "Time with Kira",
  reading: "Group reading", questions: "Kira study requests",
} as const;
export type Metric = keyof typeof metrics;
export type ActivityDay = { day: string; foreground?:number; shop?:string|null; orders?:number|null } & Record<Metric, number>;
export const sections: Record<"Overview" | "Content" | "Study", readonly Metric[]> = {
  Overview: ["views", "watch", "reading", "kira", "posts", "questions"],
  Content: ["views", "posts", "likes", "replies", "reposts"],
  Study: ["watch", "reading", "kira", "questions"],
};
export function formatMetric(metric: Metric, value: number) {
  if (metric !== "watch" && metric !== "kira" && metric !== "reading")
    return value.toLocaleString("en-NG");
  if (value < 60) return value + "s";
  if (value < 3600) return Math.floor(value / 60) + "m";
  const minutes = Math.floor(value / 60) % 60;
  return Math.floor(value / 3600) + "h" + (minutes ? " " + minutes + "m" : "");
}
export function buckets(days: ActivityDay[], metric: Metric) {
  // Seven daily, seven four-day, nine ten-day or twelve near-monthly columns.
  // Date bounds for the final partial bucket are shown on selection.
  const size = days.length <= 7 ? 1 : days.length <= 28 ? 4 : days.length <= 90 ? 10 : 31;
  const result: { from:string; to:string; total:number }[] = [];
  for (let start = 0; start < days.length; start += size) {
    const part = days.slice(start,start + size);
    result.push({ from:part[0]!.day, to:part[part.length-1]!.day,
      total:part.reduce((sum,item)=>sum+item[metric],0) });
  }
  return result;
}
