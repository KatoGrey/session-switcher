'use strict';
// Stands in for tests/run.js in a self-check (tests/test-runs.test.js): starts a process of its own that
// would run forever, as run.js starts browsers and a copy of the app, says its id, and waits.
const { spawn } = require('child_process');
const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
console.log(JSON.stringify({ pid: kid.pid }));
setInterval(() => {}, 1e6);
