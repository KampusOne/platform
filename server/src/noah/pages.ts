/** Where things are in his dashboard, for "where do I …" and "how do I add …". A test compares the paths with the menu itself. */
export type Page = { ask: RegExp; path: string; title: string; under: string; how?: string };
export const pages: Page[] = [
  { ask: /\b(?:songs?|music|audio library)\b/, path: "content/songs", title: "Music", under: "Content", how: "Press “Add a song”, choose an MP3, M4A or WAV and say where the right to use it comes from. It then shows in the story editor." },
  { ask: /\b(?:payouts?|withdraw(?:als?)?|pay (?:sellers?|vendors?|tutors?))\b/, path: "finance/payouts", title: "Payouts", under: "Money" },
  { ask: /\b(?:fees?|delivery (?:price|cost|fee)s?|service charges?|commission|pricing)\b/, path: "finance/fees", title: "Fees", under: "Money", how: "Every school has its own service charge and delivery price there, and “Copy to other schools” gives them the same." },
  { ask: /\b(?:refunds?|receipts?)\b/, path: "finance/refunds", title: "Refunds", under: "Money" },
  { ask: /\b(?:orders?|deliver(?:y|ies))\b/, path: "finance/orders", title: "Orders", under: "Money" },
  { ask: /\b(?:staff|admin (?:login|access|account)|log ?ins?|cmo|manager|permissions?|roles?|access)\b/, path: "people/staff", title: "Staff", under: "People", how: "Press “Add staff” and choose what the person may see. You can also tell me: “make a login for my CMO, marketing only”." },
  { ask: /\b(?:newsletters?)\b/, path: "content/newsletter", title: "Newsletter", under: "Content", how: "Press “Write a story”." },
  { ask: /\b(?:e-?mails?|mails?|campaigns?|broadcasts?)\b/, path: "content/email", title: "Email", under: "Content", how: "Press “Write an email” and pick a template, or tell me who should read what." },
  { ask: /\b(?:blogs?|articles?)\b/, path: "content/blog", title: "Blog", under: "Content", how: "Press “Write an article”." },
  { ask: /\b(?:landing page|website|waitlist|download links?)\b/, path: "content/website", title: "Website", under: "Content" },
  { ask: /\b(?:newsroom|campus news|news)\b/, path: "content/news", title: "Newsroom", under: "Content" },
  { ask: /\b(?:groups?|group chats?|classes)\b/, path: "content/groups", title: "Groups", under: "Content" },
  { ask: /\b(?:lessons?|tutorials?|materials?|past questions?)\b/, path: "content/materials", title: "Lessons", under: "Content" },
  { ask: /\b(?:reported|reports|moderation|flagged)\b/, path: "moderation", title: "Moderation", under: "Content" },
  { ask: /\b(?:feed|pin(?:ned)?|trending)\b/, path: "content/feed", title: "Feed", under: "Content" },
  { ask: /\b(?:maps?|mapkap|places|buildings?)\b/, path: "maps", title: "Maps", under: "Campus", how: "Press “Invite an editor” to let somebody map a campus." },
  { ask: /\b(?:calendars?|exam dates?|resumption)\b/, path: "campus/calendar", title: "Calendar", under: "Campus" },
  { ask: /\b(?:departments?|facult(?:y|ies)|courses?)\b/, path: "campus/courses", title: "Departments", under: "Campus" },
  { ask: /\b(?:guidelines?|handbooks?)\b/, path: "campus/rules", title: "Guidelines", under: "Campus" },
  { ask: /\b(?:schools?|universit(?:y|ies)|campus(?:es)?)\b/, path: "campus", title: "Schools", under: "Campus", how: "Press “Add a school”." },
  { ask: /\b(?:switch(?:es)?|sign ?ups?|maintenance|turn (?:on|off)|features?)\b/, path: "controls", title: "App switches", under: "Controls" },
  { ask: /\b(?:plans?|subscriptions?|premium|benefits?)\b/, path: "controls/plans", title: "Plans", under: "Controls" },
  { ask: /\b(?:teach|train)\b/, path: "controls/teach", title: "Teach", under: "Controls", how: "Write a fact or a rule in plain words, and Kira or I use it from then on." },
  { ask: /\b(?:slack|channels?|alerts?)\b/, path: "controls/noah", title: "Noah and Slack", under: "Controls" },
  { ask: /\bkira(?:'s)?\b/, path: "controls/kira", title: "Kira", under: "Controls" },
  { ask: /\b(?:storage|repairs?|buckets?)\b/, path: "controls/repairs", title: "Repairs", under: "Controls" },
  { ask: /\b(?:audit|history|who (?:changed|did))\b/, path: "controls/audit", title: "Audit log", under: "Controls" },
  { ask: /\b(?:products?|shops?|stores?)\b/, path: "sellers/stores", title: "Shops", under: "People" },
  { ask: /\b(?:applications?|kyc)\b/, path: "sellers", title: "Applications", under: "People" },
  { ask: /\b(?:sellers?|vendors?|tutors?|riders?)\b/, path: "sellers/active", title: "Sellers", under: "People" },
  { ask: /\b(?:badges?|verify|ban|suspend|restrict|users?|students?|accounts?)\b/, path: "people", title: "Everyone", under: "People", how: "Open the person, then choose what to do. A link to the profile and “verify him” or “suspend him” does the same here." },
  { ask: /\b(?:support|tickets?|complaints?)\b/, path: "support", title: "Support", under: "People" },
];
/** The page that a "where is" or "how do I" is about, or null when the words mean something else. */
export function pageFor(words: string): Page | null {
  if (!/^(?:where (?:is|are|can i|do i|did you put|would i|will i|to)|how (?:do|can|to|would|should) (?:i |we )?(?:(?:add|see|find|open|change|edit|set|upload|send|write|make|create|check|view|get to|approve|pay|refund|remove|delete|publish|post|invite|give|verify|ban|suspend|teach|turn|connect|manage|update|put)\b)|which page|what page|take me to|open the|show me where)\b/.test(words) || /\bfrom\b/.test(words) || words.split(" ").length > 14) return null;
  return pages.find((page) => page.ask.test(words)) ?? null;
}
