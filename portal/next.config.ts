import type { NextConfig } from "next";
import path from "node:path";

/** Addresses of the earlier staff pages, kept working for bookmarks and old notifications. */
const moved: [string, string][] = [
  ["users", "people"], ["users/:id", "people?person=:id"], ["workspaces/audit", "controls/audit"], ["workspaces/users", "people"], ["workspaces/:name", "people"], ["blocklists", "people?kind=restricted"], ["staff", "people/staff"],
  ["applications", "sellers"], ["requirements", "sellers"], ["agent-roles", "sellers/active"], ["trials", "sellers/active"], ["vendors", "sellers/active"], ["riders", "sellers/active"], ["exclusive-campaign", "sellers/active"], ["brands", "sellers/stores"],
  ["payments", "finance"], ["revenue", "finance"], ["orders", "finance/orders"], ["operations", "finance/orders"], ["payouts", "finance/payouts"], ["withdrawals", "finance/payouts"], ["pricing", "finance/fees"],
  ["content", "content/feed"], ["publishers", "content/newsletter"], ["broadcasts", "content/email"], ["website", "content/blog"], ["tutorials", "content/materials"], ["video-storage", "content/materials"], ["communities", "content/groups"], ["communities/:id", "content/groups"],
  ["universities", "campus"], ["campuses", "maps"], ["calendar", "campus/calendar"], ["academics", "campus/courses"], ["catalogue", "campus/courses"], ["sources", "campus/rules"], ["documents", "campus/files"],
  ["acquisition", "growth"], ["milestones", "growth"], ["reports", "growth/product"], ["messages-statistics", "growth/product"], ["summary", ""],
  ["ai", "controls/kira"], ["kira-studio", "controls/kira"], ["app-health", "controls/system"], ["notifications", "controls/system"], ["system", "controls/system"], ["audit", "controls/audit"],
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async redirects() {
    return [
      { source: "/agents/:path*", has: [{ type: "host" as const, value: "agents.kampusone.app" }], destination: "https://kampusone.app/agents/:path*", permanent: true },
      ...moved.map(([from, to]) => ({ source: `/admin/${from}`, destination: to ? `/admin/${to}` : "/admin", permanent: false })),
    ];
  },
  async headers() {
    // Nobody may show the staff dashboard inside another page.
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Strict-Transport-Security", value: "max-age=63072000" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
    ] }];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination:
          (process.env.KAMPUSONE_API_ORIGIN ??
            "https://platformp.divine-haze-54eb.workers.dev") + "/:path*",
      },
    ];
  },
  transpilePackages: ["@kampusone/design-tokens"],
  turbopack: {
    root: path.resolve(process.cwd(), ".."),
  },
};

export default nextConfig;
