import { privateNewsCard, sampleCard } from "@/lib/news-card";
export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";
export async function POST(request: Request) { return privateNewsCard(request); }
export async function GET() { return sampleCard(); }
