import type { Metadata } from "next";
import { SectionHub } from "@/components/ops/section-hub";

export const metadata: Metadata = { title: "Events & Moderation" };
export default function Page() { return <SectionHub hub="moderation" />; }
