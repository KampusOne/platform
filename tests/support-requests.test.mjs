import test from 'node:test';
import assert from 'node:assert/strict';
import { newRequestId, supportRequests, supportStatusLabel } from '../mobile/src/lib/support-requests.ts';

test('support remains renderable with missing lists and older incomplete records', () => {
  for (const payload of [null, {}, { requests: null }, { requests: 'unavailable' }]) assert.deepEqual(supportRequests(payload), []);
  assert.deepEqual(supportRequests({ requests: [null, {}, { id: 'ticket', subject: 'Payment help', reply: {} }] }), [
    { id: 'ticket', subject: 'Payment help', reply: null, status: 'OPEN', messages: [] },
  ]);
});

test('support preserves usable replies and states', () => {
  assert.deepEqual(supportRequests({ requests: [{ id: 'ticket', subject: 'Payment help', status: 'RESOLVED', reply: 'Your payment is confirmed.' }] }), [
    { id: 'ticket', subject: 'Payment help', status: 'RESOLVED', reply: 'Your payment is confirmed.', messages: [] },
  ]);
});

test('the threaded transcript keeps order and never shows staff identities', () => {
  const [request] = supportRequests({ requests: [{ id: 't', subject: 'Ticket missing', status: 'WAITING_ON_STUDENT', reply: 'Issued now', messages: [
    { id: 'm1', author: 'you', authorName: 'You', body: 'I paid but no ticket', createdAt: '2026-12-17T10:00:00Z' },
    { id: 'm2', author: 'system', body: 'A KampusOne support team member has joined this conversation.' },
    { id: 'm3', author: 'support', authorName: 'KampusOne Support', body: 'Issued now', createdAt: '2026-12-17T11:00:00Z' },
    { id: 'bad', author: 'support', body: '   ' },
  ] }] });
  assert.deepEqual(request.messages.map((m) => [m.author, m.authorName]), [['you', 'You'], ['system', 'KampusOne Support'], ['support', 'KampusOne Support']]);
  assert.equal(supportStatusLabel(request.status), 'Support replied');
});

test('request IDs are valid UUIDs', () => {
  assert.match(newRequestId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
