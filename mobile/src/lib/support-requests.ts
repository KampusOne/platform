export type SupportMessage = {
  id: string;
  author: 'you' | 'support' | 'system';
  authorName: string;
  body: string;
  createdAt: string | null;
};

export type SupportRequest = {
  id: string;
  subject: string;
  status: string;
  reply: string | null;
  /** Ordered oldest first. Empty for servers that predate threaded support. */
  messages: SupportMessage[];
};

function messages(value: unknown): SupportMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return [];
    const row = raw as Record<string, unknown>;
    if (typeof row.id !== 'string' || typeof row.body !== 'string' || !row.body.trim()) return [];
    const author = row.author === 'you' || row.author === 'system' ? row.author : 'support';
    return [{
      id: row.id,
      author,
      authorName: typeof row.authorName === 'string' && row.authorName ? row.authorName : author === 'you' ? 'You' : 'KampusOne Support',
      body: row.body,
      createdAt: typeof row.createdAt === 'string' ? row.createdAt : null,
    }];
  });
}

/** Saved requests can outlive API versions; only render usable records. */
export function supportRequests(payload: unknown): SupportRequest[] {
  if (!payload || typeof payload !== 'object' || !('requests' in payload) || !Array.isArray(payload.requests)) return [];
  return payload.requests.flatMap((value: unknown) => {
    if (!value || typeof value !== 'object') return [];
    const row = value as Record<string, unknown>;
    if (typeof row.id !== 'string' || !row.id || typeof row.subject !== 'string') return [];
    return [{
      id: row.id,
      subject: row.subject,
      status: typeof row.status === 'string' ? row.status : 'OPEN',
      reply: typeof row.reply === 'string' && row.reply.trim() ? row.reply : null,
      messages: messages(row.messages),
    }];
  });
}

export function supportStatusLabel(status: string) {
  return status === 'WAITING_ON_STUDENT' ? 'Support replied' : status === 'IN_REVIEW' ? 'In review' : status === 'RESOLVED' ? 'Resolved' : 'Open';
}

/** A request ID that survives retries of the same send, so the server never stores it twice. */
export function newRequestId() {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
