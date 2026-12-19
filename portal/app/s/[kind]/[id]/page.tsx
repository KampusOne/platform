import Image from 'next/image';
import { notFound } from 'next/navigation';
import { validSharedPath } from '@/lib/app-link-association';

export const metadata = {
  title: { absolute: 'Open in KampusOne' },
  description: 'Continue in the KampusOne app.',
  referrer: 'no-referrer' as const,
  robots: { index: false, follow: false }
};

const title: Record<string, string> = {
  event: 'Campus event', circle: 'Group invitation', contribute: 'Contribution form',
  community: 'Campus community', 'study-group': 'Study group', 'class-community': 'Class community',
  post: 'Campus post', message: 'Shared message', material: 'Study material',
  'exam-period': 'Exam countdown', ai: 'Kira', streak: 'Study streak', tutorial: 'Tutorial',
  profile: 'Student profile', business: 'Campus business', product: 'Product'
};

export default async function SharedPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if (!validSharedPath(kind, id)) notFound();
  // In-app browsers sometimes retain HTTPS links. This explicit tap also
  // works when a browser blocks automatic custom-scheme redirects.
  const open = 'kampusone:///s/' + kind + '/' + id;
  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24,
      background: 'radial-gradient(ellipse at 85% 0%, #ffd2b3, transparent 52%),#fbf8f2', color: '#282119' }}>
      <section style={{ maxWidth: 330, textAlign: 'center' }}>
        <Image src="/brand/kampusone-symbol-gradient.svg" priority width={68} height={68} alt="KampusOne" />
        <h1 style={{ fontWeight: 900, fontSize: 30, margin: '24px 0 12px', letterSpacing: '-0.7px' }}>{title[kind]}</h1>
        <p style={{ color: '#65574e', lineHeight: 1.55, fontSize: 15 }}>Continue in KampusOne with your student account.</p>
        <a href={open} style={{ display: 'inline-block', padding: '15px 24px', background: '#a74429',
          color: 'white', fontWeight: 600, borderRadius: 25, margin: '10px 0 20px' }}>Open in KampusOne</a>
        <p style={{ fontSize: 14 }}><a href="https://kampusone.app/download" style={{ textDecoration: 'underline', color: '#923b21' }}>Get the app</a></p>
        <p style={{ fontSize: 12, color: '#756257', lineHeight: 1.55 }}>If the app doesn’t open, use your browser’s menu to open this page in Chrome or Safari and tap again.</p>
      </section>
    </main>
  );
}
