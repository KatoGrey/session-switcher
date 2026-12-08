'use strict';

const { jsonLines } = require('./shared');

// ACP requests and replies travel in both directions on one stream. A prompt may
// legitimately stay open while the user is deciding whether to approve a tool.
// Cursor's agent and Gemini's (`agy acp`) both speak it: name and short are how its errors say who.
class AcpConnection {
  constructor(child, onRequest, onUpdate, { name = 'Cursor Agent', short = 'Cursor' } = {}) {
    this.child = child;
    this.name = name; this.short = short;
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
    child.on('close', code => close(new Error(`${name} closed (${code ?? 'interrupted'}).`)));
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
        if (msg.error) p.reject(Object.assign(new Error(msg.error.message || `${short} request failed.`), { code: msg.error.code }));
        else p.resolve(msg.result);
      }
    }, () => close(new Error(`${short} sent an ACP message larger than Switcher can read.`)));
  }
  write(payload) {
    if (this.closed || !this.child.stdin.writable) throw new Error(`${this.name} disconnected.`);
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n');
  }
  request(method, params, timeout = 45000) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = timeout && setTimeout(() => {
        this.pending.delete(id); reject(new Error(`${this.short} timed out on ${method}.`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ id, method, params }); } catch (err) { clearTimeout(timer); this.pending.delete(id); reject(err); }
    });
  }
}

module.exports = { AcpConnection };
