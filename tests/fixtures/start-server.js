'use strict';
// Starts a test copy of the app the way tests/run.js does, its input a pipe from here, says its id and
// waits to be killed (tests/test-runs.test.js). Detached, so that on Windows too it's only the pipe
// that can end it (Node would otherwise end it with this process).
const { spawn } = require('child_process');
const path = require('path');
const server = spawn(process.execPath, ['server.js'], {
  cwd: path.join(__dirname, '..', '..'),
  env: { ...process.env, SWITCHER_EXIT_WITH_PARENT: String(process.pid) },
  stdio: ['pipe', 'ignore', 'ignore'],
  detached: true,
  windowsHide: true,
});
console.log(JSON.stringify({ pid: server.pid }));
setInterval(() => {}, 1e6);
