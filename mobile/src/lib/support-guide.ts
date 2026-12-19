export const categories = [
  "ACCOUNT",
  "PAYMENT",
  "ORDER",
  "DELIVERY",
  "TUTORIAL",
  "SAFETY",
  "CONTENT",
  "APPEAL",
  "PRIVACY",
] as const;
export type Topic = (typeof categories)[number];
export type Line = { who: "You" | "Guide"; text: string };

export function supportTopic(value?: string): Topic | undefined {
  return categories.find((c) => c === value);
}
const topics: [RegExp, Topic, string][] = [
  [
    /harass|threat|stalking|blackmail|safety|scam|impersonat|abuse/i,
    "SAFETY",
    "Share the account name and where this happened. You can request a review now.",
  ],
  [
    /privacy|personal data|delete my account|blocked accounts/i,
    "PRIVACY",
    "Open Settings to review privacy controls and blocked accounts. Which setting needs attention?",
  ],
  [
    /suspend|appeal|restriction/i,
    "APPEAL",
    "What did the restriction notice say? The team can review your appeal.",
  ],
  [
    /debit|payment|paid|refund|charged|transfer|withdraw|money|payout|balance|billing/i,
    "PAYMENT",
    "Check the payment status in your order. If you were charged, include the order reference and time so the team can check it.",
  ],
  [
    /deliver|rider|pickup|dispatch/i,
    "DELIVERY",
    "Check the latest order status. Which pickup point or delivery step is affected?",
  ],
  [
    /order|marketplace|seller|product|store|vendor|cart/i,
    "ORDER",
    "Open the order and check its status. What did you expect to happen, and what do you see instead?",
  ],
  [
    /notebook|audio|flashcard|kira|document|pdf|tutorial|lesson|study|video/i,
    "TUTORIAL",
    "For study files, open Kira → Study → Notebooks and check the selected sources. Which file type or step is failing?",
  ],
  [
    /post|comment|repost|feed|message/i,
    "CONTENT",
    "Tell us which screen or post is affected. Include the post link if you have it.",
  ],
  [
    /calendar|timetable|alarms?|reminder/i,
    "ACCOUNT",
    "Check the date and time on the saved entry. For missing alerts, check notification access for KampusOne. Which part needs fixing?",
  ],
  [
    /map|directions?|location|route|building/i,
    "ACCOUNT",
    "Select your campus in Map and search for a building. If a place is missing or misplaced, share the name and nearest landmark.",
  ],
  [
    /account|password|log ?in|sign ?in|profile|verification|email/i,
    "ACCOUNT",
    "Open Settings → Account manager to check your account details. What message appeared? Leave out passwords and codes.",
  ],
  [
    /crash|loading|offline|stuck|bug|error|app |kampusone/i,
    "ACCOUNT",
    "Which screen were you on? Describe the last thing you tapped and any error message.",
  ],
];
export function guide(text: string) {
  const human =
    /\b(agent|human|someone|person|urgent|complaint|escalate|unresolved)\b|still (doesn.t|not|isn.t)|didn.t work/i.test(
      text,
    );
  const hit = topics.find(([match]) => match.test(text));
  const escalate = human || hit?.[1] === "SAFETY" || hit?.[1] === "APPEAL";
  const answer = human
    ? "A support agent can review this conversation. Include the issue and tap Send ticket when you’re ready."
    : (hit?.[2] ??
      "I can only help with KampusOne issues. Tell me which part of the app you need help with, or ask the team to review a complaint.");
  return { topic: hit?.[1], answer, escalate };
}
export const transcript = (lines: Line[]) => lines.map((l) => l.who + ": " + l.text).join("\n\n");
