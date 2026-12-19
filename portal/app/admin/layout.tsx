import localFont from "next/font/local";
import { AccessGate } from "@/components/access-gate";
import { AdminProvider } from "@/components/admin-context";

const heading = localFont({
  src: [
    { path: "../fonts/manrope-600.ttf", weight: "600" },
    { path: "../fonts/manrope-800.ttf", weight: "800" },
  ],
  display: "swap",
  variable: "--font-operations",
});

export const viewport = { themeColor: "#ffffff" };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`admin-console ${heading.variable}`}>
      <AccessGate surface="admin"><AdminProvider>{children}</AdminProvider></AccessGate>
    </div>
  );
}
