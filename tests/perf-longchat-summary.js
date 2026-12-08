// Scratch: prints a CPU profile's heaviest functions, by their own time and with what they call.
'use strict';
module.exports = function summarise(profile) {
  const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
  const dt = profile.timeDeltas; const counts = new Map();
  profile.samples.forEach((id, i) => counts.set(id, (counts.get(id) || 0) + (dt[i] || 0)));
  const name = cf => `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`;
  for (const [id, us] of counts) { const k = name(byId.get(id).callFrame); self.set(k, (self.get(k) || 0) + us); }
  const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const incl = new Map();
  for (const [id, us] of counts) { const seen = new Set(); for (let x = id; x; x = parent.get(x)) { const k = name(byId.get(x).callFrame); if (seen.has(k)) continue; seen.add(k); incl.set(k, (incl.get(k) || 0) + us); } }
  console.log('self (ms):'); for (const [k, us] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${(us / 1000).toFixed(1).padStart(7)}  ${k}`);
  console.log('inclusive (ms):'); for (const [k, us] of [...incl].sort((a, b) => b[1] - a[1]).slice(0, 45)) console.log(`  ${(us / 1000).toFixed(1).padStart(7)}  ${k}`);
};
