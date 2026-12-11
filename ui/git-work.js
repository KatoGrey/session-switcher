'use strict';
/* Live git branch + +N -M diff stat badge in the chat header & sidebar,
 * working-tree git diff viewer (/diff & badge click), and isolated Git Worktree chats. */

window.GitWorkUI = (() => {
  const cache = new Map();
  let cur = null;
  let reqSeq = 0;

  const norm = p => String(p || '').replace(/[\\/]+$/, '').toLowerCase();

  function queryFor(cwd) {
    const p = new URLSearchParams();
    if (C.key && (!cwd || norm(cwd) === norm(C.info && C.info.cwd))) p.set('key', C.key);
    else if (C.sessionId && (!cwd || norm(cwd) === norm(C.info && C.info.cwd))) p.set('session', C.sessionId);
    if (cwd) p.set('cwd', cwd);
    return p;
  }

  async function peek(cwd, { fresh = false } = {}) {
    if (!cwd) return null;
    const k = norm(cwd);
    const hit = cache.get(k);
    if (!fresh && hit && Date.now() - hit.at < 8000) return hit.st;
    const p = queryFor(cwd);
    if (fresh) p.set('fresh', '1');
    try {
      const st = await api(`/api/git/status?${p.toString()}`);
      cache.set(k, { at: Date.now(), st });
      return st;
    } catch {
      return null;
    }
  }

  function statOf(cwd) {
    if (!cwd) return null;
    const hit = cache.get(norm(cwd));
    return hit && hit.st && hit.st.isRepo ? hit.st : null;
  }

  // Compact sidebar/rail diff badge (uses cached stats only — never triggers extra fetches or idle churn).
  function badgeHtml(cwd) {
    const st = statOf(cwd);
    if (!st) return '';
    if (!st.add && !st.del && !st.isWorktree) return '';
    const bits = [];
    if (st.isWorktree) bits.push('<span class="gs-wt" title="Isolated git worktree">⑂</span>');
    if (st.add) bits.push(`<span class="gs-a">+${st.add}</span>`);
    if (st.del) bits.push(`<span class="gs-d">−${st.del}</span>`);
    return `<span class="git-stat" title="${esc(st.branch)}${st.isWorktree ? ' (worktree)' : ''}">${bits.join(' ')}</span>`;
  }

  function renderHeader(st) {
    const el = $c('cGit');
    if (!el) return;
    cur = st && st.isRepo ? st : null;
    if (!cur) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    const wt = cur.isWorktree ? '<span class="c-git-wt" title="Isolated git worktree">WT</span>' : '';
    const hasStat = cur.add > 0 || cur.del > 0 || cur.files > 0;
    const statBtn = hasStat
      ? `<button type="button" class="c-git-stat" data-git="diff" title="View working-tree git diff (${cur.files} changed file${cur.files === 1 ? '' : 's'})">${cur.add ? `<i class="d-add">+${cur.add}</i>` : ''}${cur.del ? `<i class="d-del">−${cur.del}</i>` : ''}${!cur.add && !cur.del ? `<i class="d-files">${cur.files} file${cur.files === 1 ? '' : 's'}</i>` : ''}</button>`
      : '';
    el.innerHTML = `<button type="button" class="c-git-br${cur.isWorktree ? ' wt' : ''}" data-git="menu" aria-haspopup="menu" aria-expanded="false" title="Git branch ${esc(cur.branch)}${cur.isWorktree ? ' (isolated worktree)' : ''} — click for git actions"><span class="c-git-ico" aria-hidden="true">⑂</span><span class="c-git-name">${esc(cur.branch)}</span>${wt}</button>${statBtn}`;
    el.hidden = false;
  }

  function clearHeader() {
    reqSeq++;
    cur = null;
    const el = $c('cGit');
    if (el) { el.hidden = true; el.innerHTML = ''; }
  }

  async function refresh(cwd = C.info && C.info.cwd, { fresh = false } = {}) {
    const seq = ++reqSeq;
    if (!cwd) { clearHeader(); return null; }
    const st = await peek(cwd, { fresh });
    if (seq !== reqSeq) return st;
    if (!C.info || norm(C.info.cwd) !== norm(cwd)) return st;
    renderHeader(st);
    if (typeof renderRail === 'function' && !$c('chat').hidden) renderRail();
    return st;
  }

  async function openDiff(cwd = C.info && C.info.cwd) {
    if (!cwd) return typeof viewAllChanges === 'function' ? viewAllChanges() : undefined;
    let r;
    try {
      r = await api(`/api/git/diff?${queryFor(cwd).toString()}`);
    } catch {
      return typeof viewAllChanges === 'function' ? viewAllChanges() : undefined;
    }
    if (!r || !r.isRepo) {
      return typeof viewAllChanges === 'function' ? viewAllChanges() : toast('This folder is not a git repository.', 3000);
    }
    if (!r.files || !r.files.length) {
      if (C.key && typeof viewAllChanges === 'function') {
        const soFar = await api(`/api/chat/so-far?key=${encodeURIComponent(C.key)}`).catch(() => null);
        if (soFar && soFar.files && soFar.files.length) return viewAllChanges();
      }
      toast(`Working tree on ${r.branch || 'this branch'} is clean.`, 3000);
      return undefined;
    }
    let d = $c('chgDlg');
    if (!d) {
      document.body.insertAdjacentHTML('beforeend', `<dialog id="chgDlg" class="wide chg-dlg" aria-labelledby="chgTitle"><div class="setup-head"><h3 id="chgTitle">Changes</h3><button class="icon" data-chgclose aria-label="Close">✕</button></div><div class="chg-body" id="chgBody"></div></dialog>`);
      d = $c('chgDlg');
      d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-chgclose]')) d.close(); });
    }
    $c('chgTitle').textContent = `Git diff · ${r.branch || 'working tree'} (${r.files.length} file${r.files.length === 1 ? '' : 's'})`;
    const intro = `<p class="rd-intro"><i class="d-add">+${r.add}</i> <i class="d-del">−${r.del}</i> lines${r.isWorktree ? ' · isolated worktree' : ''}${r.truncated ? ' · truncated to fit' : ''}</p>`;
    $c('chgBody').innerHTML = intro + r.files.slice(0, 60).map(f => {
      const tag = f.status === 'added' ? '<small>new file</small>' : f.status === 'deleted' ? '<small>deleted</small>' : '';
      const stat = f.add || f.del ? `<small class="chg-fs">${f.add ? `<i class="d-add">+${f.add}</i> ` : ''}${f.del ? `<i class="d-del">−${f.del}</i>` : ''}</small>` : '';
      const body = typeof diffHtml === 'function' ? (diffHtml(f.diff) || '<span class="dl">(binary or empty file)</span>') : esc(f.diff || '');
      return `<section class="chg-file"><p class="chg-fh"><b>${esc(f.path)}</b> ${tag} ${stat}</p><pre class="chg-diff">${body}</pre></section>`;
    }).join('') + (r.files.length > 60 ? `<p class="rd-intro">And ${r.files.length - 60} more files.</p>` : '');
    d.showModal();
    return r;
  }

  async function startWorktreeChat({ cwd = C.info && C.info.cwd, name = '', provider = C.provider || 'claude', initialText = '' } = {}) {
    if (window.REMOTE) { toast('Git worktrees can only be created on the PC.', 3500); return null; }
    if (!cwd) { toast('Open a project chat first to start a git worktree.', 3000); return null; }
    try {
      const r = await api('/api/git/worktree/create', { cwd, name: String(name || '').trim() });
      toast(`Created worktree on branch ${r.branch}.`, 3500);
      await ChatUI.open({ cwd: r.cwd, mode: 'new', provider, separate: true, initialText });
      return r;
    } catch (err) {
      toast(err.message || 'Could not create git worktree.', 5000);
      return null;
    }
  }

  async function promptNewWorktree(cwd = C.info && C.info.cwd) {
    if (window.REMOTE) { toast('Git worktrees can only be created on the PC.', 3500); return null; }
    if (!cwd) return null;
    const raw = await ask(
      'New git worktree',
      'Starts a fresh chat on its own branch and isolated folder so it won’t touch your current working tree. Enter a short branch name, or leave blank for an automatic name.',
      '',
      'Create worktree',
      { allowEmpty: true, maxLength: 36, placeholder: 'e.g. fix-login' }
    );
    if (raw === null) return null;
    return startWorktreeChat({ cwd, name: raw });
  }

  async function removeCurrentWorktree() {
    if (window.REMOTE || !cur || !cur.isWorktree) return;
    const wtPath = cur.cwd;
    const branch = cur.branch;
    const ok = await appConfirm(`Remove this git worktree?\n\nFolder:\n${wtPath}\n\nYour branch (${branch}) is kept in git; only the checked-out worktree folder is removed.`, { ok: 'Remove worktree', danger: true });
    if (!ok) return;
    try {
      await api('/api/git/worktree/remove', { cwd: wtPath, path: wtPath, force: false });
      cache.delete(norm(wtPath));
      toast(`Removed worktree. Branch ${branch} was kept.`, 4000);
      if (typeof closeChatView === 'function') closeChatView();
    } catch (err) {
      if (err && /uncommitted changes/i.test(err.message || '')) {
        const forceOk = await appConfirm(`${err.message}\n\nForce remove this worktree and discard its uncommitted changes?`, { ok: 'Force remove', danger: true });
        if (!forceOk) return;
        await api('/api/git/worktree/remove', { cwd: wtPath, path: wtPath, force: true });
        cache.delete(norm(wtPath));
        toast(`Force-removed worktree. Branch ${branch} was kept.`, 4000);
        if (typeof closeChatView === 'function') closeChatView();
        return;
      }
      toast(err.message || 'Could not remove worktree.', 5000);
    }
  }

  function openMenu(anchor) {
    if (!cur) return;
    const st = cur;
    const diffLabel = st.add || st.del ? `View git diff (+${st.add} −${st.del})` : 'View git diff';
    const items = [
      { glyph: '±', label: diffLabel, hint: st.files ? `${st.files} changed file${st.files === 1 ? '' : 's'}` : 'working tree', run: () => openDiff(st.cwd) },
      { glyph: '⧉', label: 'Copy branch name', hint: st.branch, run: () => copyText(st.branch, `Copied ${st.branch}.`) },
      { glyph: '↻', label: 'Refresh git status', run: () => refresh(st.cwd, { fresh: true }) },
      ...(!window.REMOTE ? [
        '-',
        ...(window.TermUI ? [{ glyph: '>_', label: 'Open Terminal here', run: () => TermUI.open({ cwd: st.cwd }) }] : []),
        { glyph: '⑂', label: 'New chat in isolated worktree…', hint: 'own branch & folder', run: () => promptNewWorktree(st.cwd) },
        ...(st.isWorktree ? ['-', { glyph: '✕', label: 'Remove this worktree…', danger: true, hint: 'keeps branch', run: () => removeCurrentWorktree() }] : []),
      ] : []),
    ];
    showMenu(anchor, items);
  }

  function handleClick(el) {
    const act = el && el.dataset && el.dataset.git;
    if (act === 'diff') return openDiff();
    if (act === 'menu') return el.getAttribute('aria-expanded') === 'true' ? closeMenu() : openMenu(el);
    return undefined;
  }

  return {
    peek,
    statOf,
    badgeHtml,
    refresh,
    clearHeader,
    openDiff,
    startWorktreeChat,
    promptNewWorktree,
    removeCurrentWorktree,
    handleClick,
    current: () => cur,
  };
})();
