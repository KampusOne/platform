import type { Metadata } from "next";
import { DeskPage } from "@/components/desk/page";

export const metadata: Metadata = { title: "Today" };
export default function AdminHome() { return <DeskPage path="" />; }
