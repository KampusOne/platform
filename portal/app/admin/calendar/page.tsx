import type { Metadata } from "next";
import { OpsCalendar } from "@/components/ops/calendar-workspace";

export const metadata: Metadata = { title: "Official calendar" };
export default function Page() { return <OpsCalendar />; }
