'use strict';
// Lite's Look menu → "Open Lite when the app starts" (openLite in lite.json, which the app's server writes): the
// desktop window opens on Lite instead of the full app. Only this computer's own copy: your home PC, shown through
// the relay, opens as it is.
const fs = require('fs');
const path = require('path');

function liteFirst(url, { dataDir, localUrl }) {
  if (url !== localUrl) return url;
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'lite.json'), 'utf8')).openLite === true ? `${localUrl}lite` : url; } catch { return url; }
}

module.exports = { liteFirst };
