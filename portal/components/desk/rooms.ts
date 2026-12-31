import type { IconName } from "./icons";

export type Section = { path: string; label: string; title: string; need: string; icon: IconName; also?: string; owner?: boolean; badge?: ("reviews" | "reports" | "applications" | "products" | "materials" | "support" | "payouts" | "disputes" | "jobs")[] };
export type Room = { id: string; label: string; icon: IconName; sections: Section[] };

/** Seven rooms. A section is one page; its permission decides who sees it, and the API checks again. */
export const rooms: Room[] = [
  { id: "today", label: "Today", icon: "today", sections: [
    { path: "", icon: "today", label: "Today", title: "Today", need: "overview.view", also: "home overview alerts pending waiting" },
    { path: "reports", icon: "chart", label: "Reports", title: "Reports and milestones", need: "analytics.view", also: "daily sign ins sales milestones goals statistics downloads CSV" },
    { path: "alerts", icon: "bell", label: "Alerts", title: "Alerts", need: "overview.view", also: "notifications activity feed news" },
  ] },
  { id: "growth", label: "Growth", icon: "growth", sections: [
    { path: "growth", icon: "chart", label: "Marketing", title: "Marketing", need: "analytics.view", also: "visits visitors page views traffic sources sign ups acquisition charts" },
    { path: "growth/product", icon: "pulse", label: "Product", title: "Product", need: "analytics.view", also: "sessions screens minutes active users retention platforms android iphone web charts" },
    { path: "growth/sales", icon: "cart", label: "Sales", title: "Sales", need: "finance.view", owner: true, also: "orders buyers sellers best selling revenue charts" },
  ] },
  { id: "money", label: "Money", icon: "money", sections: [
    { path: "finance", icon: "money", label: "Overview", title: "Money", need: "finance.view", owner: true, also: "revenue profit expenses income service charge" },
    { path: "finance/orders", icon: "bag", label: "Orders", title: "Orders", need: "marketplace.view", also: "deliveries pickup riders", badge: ["disputes"] },
    { path: "finance/payouts", icon: "bank", label: "Payouts", title: "Payouts", need: "finance.view", also: "withdrawals bank transfer sellers paid", badge: ["payouts"] },
    { path: "finance/refunds", icon: "refund", label: "Refunds", title: "Refunds and receipts", need: "finance.view", also: "payment events receipts paystack bachs" },
    { path: "finance/fees", icon: "percent", label: "Fees", title: "Fees and delivery", need: "finance.view", also: "service charge commission delivery fee kilometre pricing provider cost" },
  ] },
  { id: "people", label: "People", icon: "people", sections: [
    { path: "people", icon: "people", label: "Everyone", title: "People", need: "users.view", also: "users students accounts profiles restrict ban verify badge" },
    { path: "support", icon: "help", label: "Support", title: "Support", need: "support.view", also: "tickets help inbox complaints", badge: ["support"] },
    { path: "sellers", icon: "id", label: "Applications", title: "Seller applications", need: "agents.view", also: "agents vendors tutors riders kyc identity bank", badge: ["applications"] },
    { path: "sellers/active", icon: "tag", label: "Sellers", title: "Sellers", need: "agents.view", also: "vendors tutors riders suspend trusted trials" },
    { path: "sellers/stores", icon: "store", label: "Shops", title: "Shops and products", need: "marketplace.view", also: "storefronts products categories brands listings", badge: ["products"] },
    { path: "people/staff", icon: "team", label: "Staff", title: "Staff", need: "staff.manage", owner: true, also: "team access permissions roles" },
  ] },
  { id: "content", label: "Content", icon: "content", sections: [
    { path: "moderation", icon: "shield", label: "Moderation", title: "Moderation", need: "content.manage", also: "reports flagged insults threats take down remove", badge: ["reviews", "reports"] },
    { path: "content/feed", icon: "feed", label: "Feed", title: "Campus feed", need: "content.view", also: "posts pin spotlight highlight" },
    { path: "content/news", icon: "news", label: "Newsroom", title: "Newsroom", need: "content.manage", also: "campus news stories headlines noah punch vanguard asuu picture trending post" },
    { path: "content/newsletter", icon: "content", label: "Newsletter", title: "Newsletter", need: "content.manage", also: "kampusone campus one news publish schools" },
    { path: "content/email", icon: "mail", label: "Email", title: "Email", need: "broadcasts.view", also: "campaigns broadcast send mail audience" },
    { path: "content/blog", icon: "edit", label: "Blog", title: "Blog", need: "content.view", also: "articles seo website journal video" },
    { path: "content/website", icon: "globe", label: "Website", title: "Website", need: "content.view", also: "waitlist download links app store" },
    { path: "content/team", icon: "people", label: "Team", title: "Website team", need: "content.view", also: "website people profiles photos founders leadership" },
    { path: "content/songs", icon: "music", label: "Music", title: "Music", need: "content.view", also: "songs licensed stories audio" },
    { path: "content/materials", icon: "book", label: "Lessons", title: "Lessons and materials", need: "content.view", also: "tutorials resources past questions videos", badge: ["materials"] },
    { path: "content/groups", icon: "groups", label: "Groups", title: "Groups", need: "content.view", also: "group chats study groups communities classes take down members elections representatives" },
  ] },
  { id: "campus", label: "Campus", icon: "campus", sections: [
    { path: "campus", icon: "campus", label: "Schools", title: "Schools", need: "universities.view", also: "universities rollout live institutions" },
    { path: "maps", icon: "map", label: "Maps", title: "Campus maps", need: "universities.view", also: "mapkap places buildings editors deploy" },
    { path: "campus/calendar", icon: "calendar", label: "Calendar", title: "Academic calendar", need: "calendar.view", also: "exams resumption session semester" },
    { path: "campus/courses", icon: "building", label: "Departments", title: "Faculties and departments", need: "academic.view", also: "programmes catalogue courses corrections missing" },
    { path: "campus/rules", icon: "rules", label: "Guidelines", title: "School guidelines", need: "academic.view", also: "rules handbook sources knowledge" },
    { path: "campus/files", icon: "folder", label: "Documents", title: "Team documents", need: "documents.view", also: "files private" },
  ] },
  { id: "controls", label: "Controls", icon: "controls", sections: [
    { path: "controls", icon: "switches", label: "App switches", title: "App switches", need: "overview.view", owner: true, also: "features turn off maintenance notice sign ups" },
    { path: "controls/plans", icon: "star", label: "Plans", title: "Plans and benefits", need: "overview.view", owner: true, also: "subscription price limits standard pro squad premium free" },
    { path: "controls/kira", icon: "spark", label: "Kira", title: "Kira", need: "ai.view", also: "ai answers voice study usage likes" },
    { path: "controls/teach", icon: "teach", label: "Teach", title: "Teach Kira and Noah", need: "overview.view", owner: true, also: "train model knowledge facts answers rules learn" },
    { path: "controls/noah", icon: "plug", label: "Connections", title: "Connect Noah to Slack", need: "overview.view", owner: true, also: "bot alerts model connect" },
    { path: "controls/system", icon: "pulse", label: "System", title: "System", need: "overview.view", also: "health jobs errors releases notifications push", badge: ["jobs"] },
    { path: "controls/repairs", icon: "wrench", label: "Repairs", title: "Storage and repairs", need: "overview.view", owner: true, also: "storage space left r2 bucket database fix broken bug code kit" },
    { path: "controls/audit", icon: "history", label: "Audit log", title: "Audit log", need: "audit.view", also: "history who changed" },
  ] },
];
export const noahPage: Section = { path: "noah", icon: "noah", label: "Noah", title: "Noah", need: "overview.view", owner: true, also: "assistant ask chat operations" };
export const sections = [...rooms.flatMap((room) => room.sections), noahPage];
export const sectionAt = (path: string) => sections.find((section) => section.path === path);
export const roomOf = (path: string) => rooms.find((room) => room.sections.some((section) => section.path === path));
export const hrefOf = (path: string) => path ? `/admin/${path}` : "/admin";
/** On the staff address "/" is the dashboard itself. */
export const pathOf = (pathname: string) => pathname.replace(/^\/admin\/?/, "").replace(/^\/|\/$/g, "");
