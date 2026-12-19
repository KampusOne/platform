export type SupportMessage = {
  id: string;
  author: 'you' | 'support' | 'system' | 'guide';
  authorName: string;
  body: string;
  createdAt: string | null;
};

export type SupportRequest = {
  id: string;
  subject: string;
  body?: string;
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
    const author = row.author === 'you' || row.author === 'system' || row.author === 'guide' ? row.author : 'support';
    return [{
      id: row.id,
      author,
      authorName: typeof row.authorName === 'string' && row.authorName ? row.authorName : author === 'you' ? 'You' : author === 'guide' ? 'KampusOne guide' : 'KampusOne Support',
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
      ...(typeof row.body === "string" ? { body: row.body } : {}),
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

/** Only interpolate an authenticated API ticket identifier into a request path. */
export function supportTicketId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

export type SupportTurn = SupportMessage;

/** Only the original student submission can contain the guide transcript.
 * Never promote typed labels such as "Staff:" to authenticated support replies. */
export function ticketTurns(ticket: SupportRequest): SupportTurn[] {
  const canonical: SupportMessage[] = ticket.messages.length ? ticket.messages : [
    ...(ticket.body ? [{ id: ticket.id + '-first', author: 'you' as const, authorName: 'You', body: ticket.body, createdAt: null }] : []),
    ...(ticket.reply ? [{ id: ticket.id + '-reply', author: 'support' as const, authorName: 'KampusOne Support', body: ticket.reply, createdAt: null }] : []),
  ];
  const [opening, ...rest] = canonical;
  if (opening?.author !== 'you' || !opening.body.startsWith('You: ')) return canonical;
  const submitted = opening.body.split(/\r?\n\r?\n(?=(?:You|Guide): )/);
  return [
    ...submitted.map((turn, index): SupportTurn => {
      const guide = turn.startsWith('Guide: ');
      return {
        id: opening.id + '-' + index,
        author: guide ? 'guide' : 'you',
        authorName: guide ? 'KampusOne guide' : 'You',
        body: turn.replace(/^(You|Guide): /, ''),
        createdAt: index === submitted.length - 1 ? opening.createdAt : null,
      };
    }),
    ...rest,
  ];
}

export function ticketTitle(subject: string) {
  return subject.replace(/^App support\s*·\s*/i, '').trim() || 'Support request';
}

export function supportAttempt(previous: { body: string; clientRequestId: string } | null, body: string) {
  const trimmed = body.trim();
  return previous?.body === trimmed ? previous : { body: trimmed, clientRequestId: newRequestId() };
}
