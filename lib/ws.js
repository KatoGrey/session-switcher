'use strict';
// Minimal, zero-dependency RFC 6455 WebSocket upgrade helper for Node's http.Server.
// Used by the local-only embedded Terminal (lib/terminal.js) for low-latency bidirectional PTY streaming.
const crypto = require('crypto');

const MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME = 1024 * 1024; // 1 MB single frame safety cap

function encodeFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''), 'utf8');
  const len = data.length;
  let head;
  if (len < 126) {
    head = Buffer.allocUnsafe(2);
    head[0] = 0x80 | (opcode & 0x0f);
    head[1] = len;
  } else if (len < 65536) {
    head = Buffer.allocUnsafe(4);
    head[0] = 0x80 | (opcode & 0x0f);
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.allocUnsafe(10);
    head[0] = 0x80 | (opcode & 0x0f);
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, data]);
}

function rejectUpgrade(socket, status = 403, text = 'Forbidden') {
  try {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
  } catch { /* socket already closed */ }
  try { socket.destroy(); } catch { /* ignore */ }
}

function acceptUpgrade(req, socket, head) {
  const key = String(req.headers['sec-websocket-key'] || '').trim();
  const ver = String(req.headers['sec-websocket-version'] || '').trim();
  if (!key || ver !== '13') {
    rejectUpgrade(socket, 400, 'Bad WebSocket Request');
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + MAGIC).digest('base64');
  socket.setNoDelay(true);
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n'
    + 'Upgrade: websocket\r\n'
    + 'Connection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  let closed = false;
  let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  let fragOp = 0;
  let fragParts = [];
  let fragBytes = 0;
  const msgListeners = [];
  const closeListeners = [];

  const emitClose = (code = 1006) => {
    if (closed) return;
    closed = true;
    for (const fn of closeListeners) { try { fn(code); } catch { /* ignore */ } }
  };

  const sendRaw = frame => {
    if (closed || socket.destroyed || !socket.writable) return false;
    try { socket.write(frame); return true; } catch { emitClose(1006); return false; }
  };

  const close = (code = 1000, reason = '') => {
    if (closed) return;
    const rb = Buffer.from(String(reason || '').slice(0, 120), 'utf8');
    const payload = Buffer.allocUnsafe(2 + rb.length);
    payload.writeUInt16BE(code, 0);
    rb.copy(payload, 2);
    sendRaw(encodeFrame(0x8, payload));
    emitClose(code);
    try { socket.end(); } catch { /* ignore */ }
  };

  function dispatch(op, data) {
    if (op === 0x8) {
      const code = data.length >= 2 ? data.readUInt16BE(0) : 1000;
      close(code);
      return;
    }
    if (op === 0x9) {
      sendRaw(encodeFrame(0xA, data));
      return;
    }
    if (op === 0xA) return; // pong
    if (op === 0x1 || op === 0x2) {
      const val = op === 0x1 ? data.toString('utf8') : data;
      for (const fn of msgListeners) { try { fn(val, op === 0x2); } catch { /* ignore */ } }
    }
  }

  function pump() {
    while (buf.length >= 2 && !closed) {
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME)) { close(1009, 'Frame too large'); return; }
        len = Number(big);
        off = 10;
      }
      if (len > MAX_FRAME) { close(1009, 'Frame too large'); return; }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const payload = Buffer.allocUnsafe(len);
      buf.copy(payload, 0, off + maskLen, off + maskLen + len);
      buf = buf.subarray(off + maskLen + len);
      if (mask) {
        for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      }
      if (op >= 0x8) {
        // Control frames may be interleaved inside fragmented messages.
        dispatch(op, payload);
        continue;
      }
      if (op !== 0) {
        if (fin) {
          dispatch(op, payload);
        } else {
          fragOp = op;
          fragParts = [payload];
          fragBytes = payload.length;
        }
      } else if (fragOp) {
        fragBytes += payload.length;
        if (fragBytes > MAX_FRAME) { close(1009, 'Message too large'); return; }
        fragParts.push(payload);
        if (fin) {
          const full = Buffer.concat(fragParts, fragBytes);
          const fop = fragOp;
          fragOp = 0; fragParts = []; fragBytes = 0;
          dispatch(fop, full);
        }
      }
    }
  }

  socket.on('data', chunk => {
    if (closed) return;
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    pump();
  });
  socket.on('end', () => emitClose(1000));
  socket.on('close', () => emitClose(1006));
  socket.on('error', () => emitClose(1006));

  if (buf.length) queueMicrotask(pump);

  return {
    sendText: s => sendRaw(encodeFrame(0x1, s)),
    sendBinary: b => sendRaw(encodeFrame(0x2, b)),
    ping: () => sendRaw(encodeFrame(0x9, Buffer.alloc(0))),
    close,
    isOpen: () => !closed && !socket.destroyed,
    onMessage: fn => msgListeners.push(fn),
    onClose: fn => closeListeners.push(fn),
  };
}

module.exports = { acceptUpgrade, rejectUpgrade, encodeFrame };
