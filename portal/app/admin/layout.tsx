import type { Metadata, Viewport } from "next";
import { DeskGate } from "@/components/desk/gate";
import { lookScript } from "@/components/desk/look-script";
import "@/components/desk/desk.css";

export const metadata: Metadata = { title: { default: "Campus One dashboard", template: "%s | Campus One dashboard" } };
export const viewport: Viewport = { colorScheme: "light", themeColor: "#edf1ec" };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="desk" suppressHydrationWarning><script dangerouslySetInnerHTML={{ __html: lookScript }} /><DeskGate>{children}</DeskGate></div>;
}
