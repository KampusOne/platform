import { normalizePaymentReturn } from '../../packages/contracts/src/payment-links';

// Keep cold launches and foreground opens on the same Expo Router path.
// SharedEntry validates the type and ID before it saves anything for sign-in.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  const receipt = normalizePaymentReturn(path);
  if (receipt) return receipt;
  try {
    const u = new URL(path, 'kampusone:///');
    const native = u.protocol === 'kampusone:' && (!u.hostname || u.hostname === 's');
    const web = u.protocol === 'https:' && ['kampusone.app', 'links.kampusone.app'].includes(u.hostname);
    const target = native && u.hostname === 's' ? '/s' + u.pathname : u.pathname;
    if (!target.startsWith('/s/')) return path;
    if (!(native || web) || u.username || u.password || u.port) return '/';
    // Never let preview providers, query parameters or fragments override route IDs.
    return /^\/s\/[a-z-]+\/[A-Za-z0-9_-]+\/?$/.test(target) ? target.replace(/\/$/, '') : '/';
  } catch { return '/'; }
}
