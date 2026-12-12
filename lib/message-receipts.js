'use strict';
const { createHash } = require('node:crypto');

// Plain-text offline sends can be retried from several windows, or after
// the original response was lost. A kept chat can outlive the process.
// Save the receipt with the chat, without copying the text.
function createMessageReceipts() {
  const sending = new Map(), sent = new Map(), limit = 2048;
  function record(key, receipt) {
    sent.set(key, receipt);
    if (sent.size > limit) sent.delete(sent.keys().next().value);
  }
  const fail = (status, message) => Object.assign(new Error(message), { status });
  async function deliver(chat, text, id, send) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{12,96}$/.test(id)) throw fail(400, 'Invalid message ID.');
    const key = `${chat}:${id}`, hash = createHash('sha256').update(text).digest('hex');
    const previous = sending.get(key) || sent.get(key);
    if (previous) {
      if (previous.hash !== hash) throw fail(409, 'That message ID already belongs to a different message.');
      if (previous.uncertain) throw fail(409, 'The app restarted while sending. Check the chat before sending a new message.');
      return previous.pending;
    }
    const pending = Promise.resolve().then(send);
    sending.set(key, { hash, pending });
    try { await pending; record(key, { hash }); }
    finally { sending.delete(key); }
  }
  function snapshot() {
    return [...sent, ...Array.from(sending, ([key, { hash }]) => [key, { hash, uncertain: true }])].slice(-limit);
  }
  function restore(rows) {
    if (!Array.isArray(rows)) return;
    for (const row of rows.slice(-limit)) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || typeof row[1]?.hash !== 'string') continue;
      record(row[0], { hash: row[1].hash, uncertain: !!row[1].uncertain });
    }
  }
  return { deliver, snapshot, restore };
}
module.exports = { createMessageReceipts };
