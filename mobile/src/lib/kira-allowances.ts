export type Allowance = { limit: number | null; remaining: number | null; resetsAt?: string | null };
export type KiraUsage = {
  tier: "standard" | "pro";
  askSession?: Allowance & { windowMinutes: number };
  study: Allowance;
  imports?: Allowance;
};

export function usageSummary(usage: KiraUsage) {
  const rows: string[] = [];
  const add = (name: string, limit: Allowance | undefined, period: string) => {
    if (!limit) return;
    if (limit.remaining === null) {
      if (limit.limit === null) rows.push(name + " · No personal cap");
      return;
    }
    if (limit.limit === null) return;
    rows.push(`${name} · ${limit.remaining} of ${limit.limit} left ${period}`);
  };
  if (usage.askSession)
    add("Chat", usage.askSession, `in this ${usage.askSession.windowMinutes}-minute window`);
  add("Study", usage.study, usage.tier === "pro" ? "this month" : "in your trial");
  add("Imports", usage.imports, "this week");
  return rows;
}

export function reachedLimit(usage: KiraUsage | undefined, chat: boolean, file: boolean, now: number) {
  if (!usage) return;
  const exhausted = (limit: Allowance | undefined) =>
    limit?.remaining === 0 &&
    limit.limit !== null &&
    (!limit.resetsAt || !Number.isFinite(Date.parse(limit.resetsAt)) || Date.parse(limit.resetsAt) > now);
  if (chat && usage.askSession && exhausted(usage.askSession)) {
    const { limit, windowMinutes, resetsAt } = usage.askSession;
    return {
      message: `Chat limit reached. You’ve used ${limit} messages in ${windowMinutes} minutes.`,
      resetsAt,
    };
  }
  if (!chat && exhausted(usage.study)) {
    const { limit, resetsAt } = usage.study;
    return {
      message: `Study limit reached. You’ve used all ${limit} generations ${usage.tier === "pro" ? "this month" : "in your trial"}.`,
      resetsAt,
    };
  }
  if (file && usage.imports && exhausted(usage.imports)) {
    const { limit, resetsAt } = usage.imports;
    return { message: `You’ve used all ${limit} imports this week. Remove the file to send text.`, resetsAt };
  }
}

export function resetLabel(value: string | null | undefined, now: number) {
  const stamp = Date.parse(value || "");
  if (!Number.isFinite(stamp) || stamp <= now) return "";
  const d = new Date(stamp);
  return (
    " Try again " +
    (d.toDateString() === new Date(now).toDateString()
      ? "at " + d.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })
      : "on " +
        d.toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })) +
    "."
  );
}
