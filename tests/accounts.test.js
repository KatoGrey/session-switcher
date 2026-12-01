'use strict';
// Extra accounts keep one CLAUDE.md: a link to the main account's file, made when the account is created
// and put in place of an older copy when settings are kept in step. Settings files are still copied.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The accounts module reads the home folder once when it loads, so it gets a throwaway one.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-accounts-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const accounts = require('../lib/accounts');

const main = path.join(home, '.claude');
fs.mkdirSync(main, { recursive: true });
fs.writeFileSync(path.join(main, 'CLAUDE.md'), '# rules\n');
fs.writeFileSync(path.join(main, 'settings.json'), '{"model":"opus"}\n');
const cfg = accounts.loadConfig(path.join(home, 'no-such-config.json'));
const mainRules = path.join(main, 'CLAUDE.md');

// Windows needs developer mode for file symlinks; without it the module copies, and these checks don't apply.
const canLink = (() => {
  const probe = path.join(home, 'probe-link');
  try { fs.symlinkSync(mainRules, probe, 'file'); fs.unlinkSync(probe); return true; } catch { return false; }
})();
const skip = !canLink && 'file symlinks aren’t allowed here';

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test('accounts: a new account links CLAUDE.md to the main copy and copies settings', { skip }, () => {
  const { account } = accounts.createAccount(cfg, 'Spare');
  const rules = path.join(account.configDir, 'CLAUDE.md');
  assert.ok(fs.lstatSync(rules).isSymbolicLink());
  assert.equal(fs.realpathSync(rules), fs.realpathSync(mainRules));
  assert.ok(fs.lstatSync(path.join(account.configDir, 'settings.json')).isFile());
  assert.deepEqual(accounts.syncSettings(cfg, account), []);
});

test('accounts: an older copy of CLAUDE.md becomes a link, keeping a backup', { skip }, () => {
  const a = { id: 'old', name: 'Old', configDir: path.join(home, '.claude-old') };
  fs.mkdirSync(a.configDir, { recursive: true });
  fs.writeFileSync(path.join(a.configDir, 'CLAUDE.md'), '# older rules\n');
  assert.ok(accounts.syncSettings(cfg, a).includes('CLAUDE.md'));
  const rules = path.join(a.configDir, 'CLAUDE.md');
  assert.ok(fs.lstatSync(rules).isSymbolicLink());
  assert.equal(fs.readFileSync(rules, 'utf8'), '# rules\n');
  assert.equal(fs.readFileSync(`${rules}.switcher-bak`, 'utf8'), '# older rules\n');
  assert.deepEqual(accounts.syncSettings(cfg, a), []);
});

// The app's regular check (every 90 s) used to run `claude auth status` for every account each time.
test('accounts: the regular check asks Claude Code again only when the sign-in files change, or after a long while', async () => {
  const sys = require('../lib/system');
  const realRun = sys.runClaude, realNow = Date.now;
  let runs = 0, answer = { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'me@example.com' }) }, t = realNow();
  sys.runClaude = async () => { runs++; return answer; };
  Date.now = () => t;
  try {
    const a = { ...cfg.accounts.find(x => x.isDefault), id: 'poll-test' };
    const poll = () => accounts.verify(cfg, a, { maxAgeMs: accounts.RECHECK_MS });
    await poll();
    assert.equal(runs, 1);
    t += 90 * 1000; await poll();
    t += 20 * 60 * 1000; await poll();
    assert.equal(runs, 1, 'nothing changed: the answer stands');
    fs.writeFileSync(path.join(a.configDir, '.credentials.json'), '{"claudeAiOauth":{}}');   // a sign-in (or out) writes these
    await poll();
    assert.equal(runs, 2, 'signed in or out: asked again at once');
    t += accounts.RECHECK_MS; await poll();
    assert.equal(runs, 3, 'and every half hour anyway');
    await accounts.verify(cfg, a, { maxAgeMs: 0 });
    assert.equal(runs, 4, 'a check the app asks for itself (after a sign-in) still always runs');
    answer = { code: 1, stdout: '', stderr: 'network down' };
    await accounts.verify(cfg, a, { maxAgeMs: 0 });
    t += 60 * 1000; await poll();
    assert.equal(runs, 5);
    t += 5 * 60 * 1000; await poll();
    assert.equal(runs, 6, 'one that failed is tried again sooner');
  } finally {
    sys.runClaude = realRun; Date.now = realNow;
    try { fs.unlinkSync(path.join(cfg.accounts.find(x => x.isDefault).configDir, '.credentials.json')); } catch { /* never made */ }
  }
});
