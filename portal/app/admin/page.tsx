import type { Metadata } from "next";
import { OpsOverview } from "@/components/ops/overview";

export const metadata: Metadata = { title: "Overview" };

export default function AdminPage() {
  return <OpsOverview />;
}
