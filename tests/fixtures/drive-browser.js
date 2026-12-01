'use strict';
// Starts a browser through tests/browser.js, says its process id, then waits to be killed (tests/test-runs.test.js).
const { launch } = require('../browser');
launch({ width: 400, height: 300 }).then(
  b => console.log(JSON.stringify({ pid: b.pid })),
  err => { console.log(JSON.stringify({ error: err.message })); process.exit(0); },
);
setInterval(() => {}, 1e6);
