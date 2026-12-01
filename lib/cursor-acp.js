'use strict';

const { jsonLines } = require('./shared');

// ACP requests and replies travel in both directions on one stream. A prompt may
// legitimately stay open while the user is deciding whether to approve a tool.
class AcpConnection {
  constructor(child, onRequest, onUpdate) {
    this.child = child;
    this.nextId = 0;
    this.pending = new Map();
    this.closed = false;
    const close = err => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
      this.pending.clear();
    };
    child.on('error', close);
    child.stdin.on('error', close);
    child.on('close', code => close(new Error(`Cursor Agent closed (${code ?? 'interrupted'}).`)));
    child.stderr.resume(); // keep diagnostics and credentials out of chat history
    jsonLines(child.stdout, line => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (!msg || msg.jsonrpc !== '2.0') return;
      if (msg.method && msg.id !== undefined) {
        Promise.resolve().then(() => onRequest(msg.method, msg.params || {})).then(
          result => this.write({ id: msg.id, result }),
          err => this.write({ id: msg.id, error: { code: err.code || -32603, message: err.message } })
        ).catch(close);
      } else if (msg.method) {
        try { onUpdate(msg.method, msg.params || {}); } catch (err) { close(err); }
      } else {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id); clearTimeout(p.timer);
        if (msg.error) p.reject(Object.assign(new Error(msg.error.message || 'Cursor request failed.'), { code: msg.error.code }));
        else p.resolve(msg.result);
      }
    }, () => close(new Error('Cursor sent an ACP message larger than Switcher can read.')));
  }
  write(payload) {
    if (this.closed || !this.child.stdin.writable) throw new Error('Cursor Agent disconnected.');
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n');
  }
  request(method, params, timeout = 45000) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = timeout && setTimeout(() => {
        this.pending.delete(id); reject(new Error(`Cursor timed out on ${method}.`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ id, method, params }); } catch (err) { clearTimeout(timer); this.pending.delete(id); reject(err); }
    });
  }
}

module.exports = { AcpConnection };
