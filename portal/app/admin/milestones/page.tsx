import type { Metadata } from "next";
import { OpsMilestones } from "@/components/ops/milestones";

export const metadata: Metadata = { title: "Milestones" };
export default function Page() { return <OpsMilestones />; }
