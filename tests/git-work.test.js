'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const gitWork = require('../lib/git-work');

function gitSync(cwd, args) {
  const r = cp.spawnSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  return String(r.stdout || '').trim();
}

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-gitwork-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  gitSync(dir, ['init', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 1;\nconst b = 2;\nconst c = 3;\n', 'utf8');
  gitSync(dir, ['add', 'app.js']);
  gitSync(dir, ['commit', '-m', 'Initial commit']);
  return fs.realpathSync.native(dir);
}

test('git-work: status, +add/-del diff stats, and unified diff including untracked files', async t => {
  const dir = makeRepo(t);
  const clean = await gitWork.gitStatus(dir, { fresh: true });
  assert.equal(clean.isRepo, true);
  assert.equal(clean.branch, 'main');
  assert.equal(clean.dirty, false);
  assert.equal(clean.add, 0);
  assert.equal(clean.del, 0);
  assert.equal(clean.isWorktree, false);

  // Modify tracked file (+2, -1) and add untracked file.
  fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 1;\nconst b = 20;\nconst d = 4;\nconst c = 3;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'extra.txt'), 'hello\nworld\n', 'utf8');

  const dirty = await gitWork.gitStatus(dir, { fresh: true });
  assert.equal(dirty.dirty, true);
  assert.equal(dirty.add, 2);
  assert.equal(dirty.del, 1);
  assert.equal(dirty.files, 2);
  assert.equal(dirty.untracked, 1);

  const diff = await gitWork.gitDiff(dir);
  assert.equal(diff.isRepo, true);
  assert.equal(diff.branch, 'main');
  assert.ok(diff.files.some(f => f.path === 'app.js' && f.add === 2 && f.del === 1 && f.diff.includes('+const b = 20;')));
  assert.ok(diff.files.some(f => f.path === 'extra.txt' && f.status === 'added' && f.diff.includes('+hello')));
});

test('git-work: non-git folder reports isRepo: false cleanly', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-nongit-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const st = await gitWork.gitStatus(dir, { fresh: true });
  assert.equal(st.isRepo, false);
});

test('git-work: create, detect, refuse dirty/arbitrary remove, and cleanly remove isolated worktree', async t => {
  const dir = makeRepo(t);

  // Create isolated worktree on branch ss/feat-login.
  const wt = await gitWork.createWorktree(dir, { name: 'Feat Login!' });
  assert.equal(wt.ok, true);
  assert.equal(wt.branch, 'ss/feat-login');
  assert.ok(fs.existsSync(wt.cwd));
  assert.ok(wt.cwd.includes(path.join('.claude', 'worktrees', 'feat-login')));

  // Main repo remains clean because .claude/worktrees/ is excluded locally via .git/info/exclude.
  const mainSt = await gitWork.gitStatus(dir, { fresh: true });
  assert.equal(mainSt.dirty, false, 'creating worktree must not dirty main repo status');

  // Status inside the worktree recognizes it as a linked worktree on ss/feat-login.
  const wtSt = await gitWork.gitStatus(wt.cwd, { fresh: true });
  assert.equal(wtSt.isRepo, true);
  assert.equal(wtSt.isWorktree, true);
  assert.equal(wtSt.branch, 'ss/feat-login');

  // Worktree list includes main + linked worktree.
  const list = await gitWork.listWorktrees(dir);
  assert.equal(list.length, 2);
  assert.ok(list.some(x => x.main));
  assert.ok(list.some(x => !x.main && x.branch === 'ss/feat-login'));

  // Refuses removing the main checkout or an arbitrary non-worktree directory.
  await assert.rejects(() => gitWork.removeWorktree(dir, dir), /not a linked git worktree/i);
  const decoy = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-decoy-'));
  t.after(() => { try { fs.rmSync(decoy, { recursive: true, force: true }); } catch { /* ignore */ } });
  await assert.rejects(() => gitWork.removeWorktree(dir, decoy), /not a linked git worktree/i);

  // Dirty worktree refuses non-forced removal.
  fs.writeFileSync(path.join(wt.cwd, 'scratch.txt'), 'uncommitted', 'utf8');
  await assert.rejects(() => gitWork.removeWorktree(dir, wt.cwd), err => err && err.dirty === true);

  // Once clean, worktree removes cleanly while keeping the branch intact.
  fs.unlinkSync(path.join(wt.cwd, 'scratch.txt'));
  const rm = await gitWork.removeWorktree(dir, wt.cwd);
  assert.equal(rm.ok, true);
  assert.equal(fs.existsSync(wt.cwd), false);
  const branches = gitSync(dir, ['branch', '--list', 'ss/feat-login']);
  assert.ok(branches.includes('ss/feat-login'), 'branch is preserved after worktree removal');
});
