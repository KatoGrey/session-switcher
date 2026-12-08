// Listens to the app's event stream (a GET) for N seconds and counts what it says. Measuring tool only.
// node tests/perf-sse-live.js [port] [seconds]
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const port = Number(process.argv[2]) || 4777, secs = Number(process.argv[3]) || 60;
const token = process.env.SS_TOKEN || fs.readFileSync(path.join(process.env.APPDATA, 'Session Switcher', 'app-token'), 'utf8').trim();
const stats = new Map(); let buf = '';
const req = http.get({ host: '127.0.0.1', port, path: `/api/events?token=${token}&stream=perf${process.pid}` }, res => {
  res.setEncoding('utf8');
  res.on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const type = (block.match(/^event: (.*)$/m) || [, 'message'])[1];
      const s = stats.get(type) || { n: 0, bytes: 0, same: 0 }; s.n++; s.bytes += block.length; stats.set(type, s);
      // The same as the last one of its kind (an activity list's own time left out)?
      const body = (block.match(/^data: (.*)$/m) || [, ''])[1].replace(/"at":\d+/g, '');
      if (s.last === body) s.same++; s.last = body;
    }
  });
});
setTimeout(() => {
  req.destroy();
  console.log(`In ${secs} s:`);
  for (const [t, s] of [...stats].sort((a, b) => b[1].bytes - a[1].bytes)) console.log(`  ${t.padEnd(14)} ${String(s.n).padStart(4)} events ${String(s.bytes).padStart(9)} B, ${s.same} the same as the one before`);
  process.exit(0);
}, secs * 1000);
