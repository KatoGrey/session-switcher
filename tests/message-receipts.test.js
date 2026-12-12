'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMessageReceipts } = require('../lib/message-receipts');

test('a kept chat retains a receipt even after a lost response and restart', async () => {
  const id = 'offline-123456789', text = 'A private message', first = createMessageReceipts();
  let count = 0;
  await first.deliver('chat', text, id, () => { count++; });
  const snapshot = JSON.stringify(first.snapshot());
  assert.ok(!snapshot.includes(text));
  const next = createMessageReceipts();
  next.restore(JSON.parse(snapshot));
  await next.deliver('chat', text, id, () => { count++; });
  assert.equal(count, 1);
  await assert.rejects(next.deliver('chat', 'Different', id, () => { count++; }), { status: 409 });
  await next.deliver('chat', text, id + '-two', () => { count++; });
  assert.equal(count, 2);
});

test('pending handoffs require review and retries of a known failure stay possible', async () => {
  const id = 'offline-123456789', first = createMessageReceipts();
  let done;
  const message = first.deliver('chat', 'Text', id, () => new Promise(resolve => { done = resolve; }));
  await Promise.resolve();
  const next = createMessageReceipts();
  next.restore(first.snapshot());
  await assert.rejects(next.deliver('chat', 'Text', id, () => assert.fail('duplicate')), /check the chat/i);
  done(); await message;
  await assert.rejects(first.deliver('other', 'Text', id, () => { throw Error('Failed to send'); }), /Failed to send/);
  let retried = false;
  await first.deliver('other', 'Text', id, () => { retried = true; });
  assert.equal(retried, true);
});
