import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeskPage } from "@/components/desk/page";
import { sectionAt, sections } from "@/components/desk/rooms";

type Props = { params: Promise<{ path: string[] }> };
export const dynamicParams = false;
export function generateStaticParams() { return sections.filter((section) => section.path).map((section) => ({ path: section.path.split("/") })); }
export async function generateMetadata({ params }: Props): Promise<Metadata> { return { title: sectionAt((await params).path.join("/"))?.title }; }
export default async function AdminSection({ params }: Props) {
  const path = (await params).path.join("/");
  if (!sectionAt(path)) notFound();
  return <DeskPage path={path} />;
}
