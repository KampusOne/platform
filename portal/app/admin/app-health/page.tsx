import type { Metadata } from "next";
import { SectionHub } from "@/components/ops/section-hub";

export const metadata: Metadata = { title: "App Health" };
export default function Page() { return <SectionHub hub="app-health" />; }
