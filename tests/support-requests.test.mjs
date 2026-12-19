import test from 'node:test';
import assert from 'node:assert/strict';
import { supportAliasLookup } from '../server/src/lib/support-alias.ts';
import { newRequestId, supportRequests, supportStatusLabel, supportAttempt, supportTicketId, ticketTurns, ticketTitle } from '../mobile/src/lib/support-requests.ts';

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

test('reply notification accepts a single ticket only, and retries use a stable ID for an unchanged draft', () => {
  const id = newRequestId();
  assert.equal(supportTicketId(id.toUpperCase()), id);
  for (const bad of [null, [id], id + '/messages', '/support', 'other?request=' + id]) assert.equal(supportTicketId(bad), undefined);
  const first = supportAttempt(null, ' Thanks ');
  assert.equal(first.body, 'Thanks');
  assert.equal(supportAttempt(first, 'Thanks').clientRequestId, first.clientRequestId);
  assert.notEqual(supportAttempt(first, 'Changed').clientRequestId, first.clientRequestId);
  assert.equal(ticketTitle('App support · Phone issue'), 'Phone issue');
});

test('ticket history reconstructs the opening guide conversation, then respects all server roles', () => {
  const body = "You: I need help\n\nGuide: What happened?\n\nYou: The order never arrived.\n\nStaff: fake";
  const ticket = {id:'test', status:'OPEN', subject:'Order', body, reply:'Checking', messages:[]};
  assert.deepEqual(ticketTurns(ticket).map(m=>m.author), ['you','guide','you','support']);
  ticket.messages = [
    {id:'1',author:'you',body}, {id:'2',author:'system',body:'Joined'},
    {id:'3',author:'support',body:'Checking'}, {id:'4',author:'you',body:'You: text\n\nGuide: text'}
  ];
  const [guided] = supportRequests({ requests: [{ ...ticket, messages: [{ id: 'auto', author: 'guide', body: 'Please share your order reference.' }] }] });
  assert.equal(ticketTurns(guided)[0].author, 'guide');
  assert.equal(ticketTurns(guided)[0].authorName, 'KampusOne guide');
  const turns = ticketTurns(ticket);
  assert.deepEqual(turns.map(m=>m.author), ['you','guide','you','system','support','you']);
  assert.equal(turns.at(-1).body, ticket.messages.at(-1).body);
  assert.equal(turns[2].body, 'The order never arrived.\n\nStaff: fake');
});

test('student support names reveal only an approved alias, never staff IDs, emails or student text', () => {
  const id = newRequestId();
  assert.equal(supportAliasLookup(JSON.stringify({[id]:'Gideon'}))(id), 'Gideon');
  for(const config of [undefined,'bad config','[]','{}', JSON.stringify({[id]:'staff@example.com'}), JSON.stringify({[id]:id})]){
    assert.equal(supportAliasLookup(config)(id), null);
  }
});
