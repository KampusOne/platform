import type { Metadata } from "next";
import { OpsSupportInbox } from "@/components/ops/support-inbox";

export const metadata: Metadata = { title: "Support inbox" };
export default function Page() { return <OpsSupportInbox />; }
