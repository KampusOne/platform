import type { Metadata } from "next";
import { ScopedAdminDashboard } from "@/components/scoped-admin-dashboard";

export const metadata: Metadata = { title: "Operations summary" };
// The previous overview (daily report, finance summary, GMV) stays available unchanged.
export default function Page() { return <ScopedAdminDashboard />; }
