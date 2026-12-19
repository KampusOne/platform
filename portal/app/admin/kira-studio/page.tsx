import type { Metadata } from "next";
import { SectionHub } from "@/components/ops/section-hub";

export const metadata: Metadata = { title: "Kira & Studio" };
export default function Page() { return <SectionHub hub="kira-studio" />; }
