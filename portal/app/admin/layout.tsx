import type { Metadata, Viewport } from "next";
import { DeskGate } from "@/components/desk/gate";
import "@/components/desk/desk.css";

export const metadata: Metadata = { title: { default: "Campus One dashboard", template: "%s | Campus One dashboard" } };
export const viewport: Viewport = { colorScheme: "light", themeColor: "#edf1ec" };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="desk"><DeskGate>{children}</DeskGate></div>;
}
