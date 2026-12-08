// Navigation animation, responsiveness, and rendering performance checks across v6 and classic layouts.
const { sleep } = require('./browser');
const demo = require('./demo');

module.exports = [
  {
    name: 'nav motion phase 1',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(700);
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); V6.set(true); go('hub'); return 1`);
      await sleep(900);

      // 1. .v6-day and .v6-recap must not replay entrance animations on redraw.
      const dayAnim = await b.eval(`
        Day.recap = true; renderDay();
        const day = document.querySelector('#secDay .v6-day, .v6-day');
        const recap = document.querySelector('#secRecap .v6-recap, .v6-recap');
        return {
          day: day ? getComputedStyle(day).animationName : null,
          recap: recap ? getComputedStyle(recap).animationName : null,
        };
      `);
      t.check('day band and weekly recap do not replay entrance animation on redraw',
        dayAnim.day === 'none' && dayAnim.recap === 'none', dayAnim);

      // 2. Hub jump bar avoids per-frame backdrop-filter blur during scroll.
      const hubGpu = await b.eval(`
        const jump = document.getElementById('hubJump');
        return { jumpBlur: jump ? getComputedStyle(jump).backdropFilter : null };
      `);
      t.check('floating hub section bar does not use per-frame backdrop-filter blur',
        hubGpu.jumpBlur === 'none', hubGpu);

      // 3. Sidebar .v6-nav-ind transitions transform only (no width/height layout transitions),
      //    and live renderNav() updates preserve .nav-destinations and .v6-nav-ind DOM identity.
      const navKeep = await b.eval(`
        const dest = document.querySelector('#nav .nav-destinations');
        const ind = document.querySelector('#nav .v6-nav-ind');
        const tp = ind ? getComputedStyle(ind).transitionProperty : '';
        // Trigger a live activity text change (a chat status label changes in Active now)
        const act = S.activity.find(x => !x.parentKey && x.phase !== 'ended');
        if (act) { act._origTitle = act.title; act.title = (act.title || 'Chat') + ' *'; }
        renderNav();
        if (act) { act.title = act._origTitle; delete act._origTitle; }
        return {
          hasDest: !!dest,
          hasInd: !!ind,
          transformOnly: !!tp && !/\\b(width|height|all)\\b/.test(tp),
          tp,
          sameDest: document.querySelector('#nav .nav-destinations') === dest,
          sameInd: document.querySelector('#nav .v6-nav-ind') === ind,
        };
      `);
      t.check('sidebar indicator transitions GPU transform only (no width/height)',
        navKeep.hasInd && navKeep.transformOnly, navKeep);
      t.check('live renderNav() patches sidebar without tearing down nav-destinations or indicator',
        navKeep.sameDest && navKeep.sameInd, navKeep);

      // 4. renderBar() skips DOM rewrites when pulse & account chip have not changed.
      const barKeep = await b.eval(`
        renderBar();
        const pChild = document.getElementById('pulse')?.firstElementChild;
        const uChild = document.getElementById('usechip')?.firstElementChild;
        renderBar();
        return {
          samePulse: !!pChild && document.getElementById('pulse')?.firstElementChild === pChild,
          sameChip: !!uChild && document.getElementById('usechip')?.firstElementChild === uChild,
        };
      `);
      t.check('renderBar() avoids redundant DOM rewrites when unchanged',
        barKeep.samePulse && barKeep.sameChip, barKeep);

      // 5. Project hero does not run two simultaneous drift/Ken Burns animations when a banner image is present.
      await b.eval(`const p = S.projects.find(x => S.worlds[x.cwd]?.banner) || S.projects[0]; await go('folder', p.cwd); return 1`);
      await sleep(700);
      await b.eval(`
        const hero = document.getElementById('wpHero'), art = hero?.querySelector('.wp-art');
        if (hero && art && !art.querySelector('img')) {
          hero.classList.add('has-art');
          const img = document.createElement('img');
          img.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
          art.appendChild(img);
        }
        return 1;
      `);
      await sleep(200);
      const heroAnim = await b.eval(`
        const art = document.querySelector('.wp-hero .wp-art');
        const img = document.querySelector('.wp-hero .wp-art img');
        const running = el => el ? el.getAnimations().filter(a => a.playState === 'running').length : 0;
        return { artAnim: running(art), imgAnim: running(img), hasImg: !!img };
      `);
      t.check('project hero runs at most one drift animation (no double Ken Burns)',
        heroAnim.hasImg && heroAnim.artAnim + heroAnim.imgAnim <= 1, heroAnim);

      // 6. Work view sets body.view-work (avoiding top-level body:has selector).
      await b.eval(`await go('work'); return 1`);
      await sleep(500);
      const workCls = await b.eval(`return document.body.classList.contains('view-work')`);
      await b.eval(`await go('hub'); return 1`);
      await sleep(500);
      const hubCls = await b.eval(`return !document.body.classList.contains('view-work')`);
      t.check('view-work body class tracks Work page cleanly without body:has()',
        workCls && hubCls, { workCls, hubCls });

      // 7. Chat view: no scrolling backdrop-filter blur on .c-head or full-scroller mask-image on .c-scroll,
      //    lightbox toggles body.lightbox-open, and O(1) block lookup + ChatMap remain accurate.
      await b.eval(`await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} }); return 1`);
      await sleep(1600);
      const chatGpu = await b.eval(`
        const head = document.querySelector('#chat .c-head');
        const sc = document.getElementById('cScroll');
        const cs = sc ? getComputedStyle(sc) : null;
        return {
          headBlur: head ? getComputedStyle(head).backdropFilter : null,
          scrollMask: cs ? (cs.maskImage || cs.webkitMaskImage || 'none') : null,
        };
      `);
      t.check('chat header and scroller avoid per-frame backdrop-filter and mask-image compositing',
        chatGpu.headBlur === 'none' && chatGpu.scrollMask === 'none', chatGpu);

      const lbCheck = await b.eval(`
        const pic = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
        openGallery(pic);
        const on = document.body.classList.contains('lightbox-open') && Number(getComputedStyle(document.getElementById('toaster')).zIndex) >= 95;
        closeLightbox();
        const off = !document.body.classList.contains('lightbox-open');
        return { on, off };
      `);
      t.check('lightbox toggles body.lightbox-open and keeps toasts above it',
        lbCheck.on && lbCheck.off, lbCheck);

      // O(1) block index & ChatMap accuracy on long chat
      const feedCheck = await b.eval(`
        const feed = document.getElementById('cFeed');
        const at = new Date().toISOString();
        for (let i = 0; i < 35; i++) {
          handle({ kind: 'user', text: 'Marker message ' + i, images: [], at, local: true, seq: 90000 + i * 3 });
          handle({ kind: 'assistant', mid: 'p1m' + i, at, model: 'claude-opus-5-5', seq: 90001 + i * 3, blocks: [
            { type: 'tool', id: 'p1t' + i, name: 'Read', summary: 'file' + i + '.js', detail: '{}', detailKind: 'json' },
            { type: 'text', id: 'p1x' + i, text: 'Reply ' + i },
          ] });
          handle({ kind: 'assistant', mid: 'p1m' + i, at, model: 'claude-opus-5-5', seq: 90002 + i * 3, blocks: [
            { type: 'tool', id: 'p1t' + i, name: 'Read', summary: 'file' + i + '.js', detail: '{}', detailKind: 'json', result: { text: 'done', isError: false, images: [] } },
          ] });
        }
        drawMap();
        const tools = feed.querySelectorAll('.tool[data-tool-id="p1t10"]');
        const map = document.getElementById('cMap');
        const youMarks = map ? map.querySelectorAll('.cm.you') : [];
        const firstTip = youMarks.length ? youMarks[0].getAttribute('title') : '';
        const lastTip = youMarks.length ? youMarks[youMarks.length - 1].getAttribute('title') : '';
        return {
          dedupedTool: tools.length === 1 && !!tools[0].querySelector('.t-st.ok'),
          mapShown: !!map && !map.hidden,
          markCount: youMarks.length,
          firstTip,
          lastTip,
          tipOk: /^You: .+\\S/.test(firstTip) && /^You: Marker message/.test(lastTip),
          hasBlockIndex: typeof BLOCKS === 'object' && BLOCKS instanceof Map && BLOCKS.size >= 35,
        };
      `);
      t.check('feed indexes blocks in O(1) Map, deduplicates tool updates, and ChatMap stays accurate',
        feedCheck.dedupedTool && feedCheck.mapShown && feedCheck.markCount >= 35 && feedCheck.tipOk && feedCheck.hasBlockIndex, feedCheck);

      await b.eval(`ChatUI.close(true); V6.set(false); return 1`);
    },
  },
  {
    name: 'nav motion phase 2',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(700);
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); V6.set(true); go('hub'); return 1`);
      await sleep(800);

      // 1. Directional nav-dir (lateral / forward / back) + scoped world-banner cleanup.
      const dirs = await b.eval(`return (async () => {
        const seen = [];
        const orig = document.startViewTransition.bind(document);
        let lastVt = null;
        document.startViewTransition = fn => {
          const d = document.documentElement.dataset.navDir || null;
          const oldBanner = !!document.querySelector('[style*="world-banner"]');
          const vt = orig(() => {
            fn();
            const newBanner = !!document.querySelector('[style*="world-banner"]');
            seen.push({ dir: d, oldBanner, newBanner, view: S.view });
          });
          lastVt = vt;
          return vt;
        };
        try {
          await go('work');
          if (lastVt) await Promise.race([lastVt.finished.catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
          await go('hub');
          if (lastVt) await Promise.race([lastVt.finished.catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
          const p = S.projects[0];
          await go('folder', p.cwd);
          if (lastVt) await Promise.race([lastVt.finished.catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
          const restBanner = !!document.querySelector('#wpHero .wp-art[style*="world-banner"]');
          await go('work');
          if (lastVt) await Promise.race([lastVt.finished.catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
          await go('folder', p.cwd);
          if (lastVt) await Promise.race([lastVt.finished.catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
          goBackPage();
          if (lastVt) await Promise.race([lastVt.finished.catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
          await new Promise(r => setTimeout(r, 30));
          return {
            seen,
            restBanner,
            afterDir: document.documentElement.dataset.navDir || null,
            afterBanner: !!document.querySelector('[style*="world-banner"]'),
          };
        } finally {
          document.startViewTransition = orig;
        }
      })()`);
      const toWork = dirs.seen[0], toFolder = dirs.seen[2], folderToWork = dirs.seen[3], backFromFolder = dirs.seen[5];
      t.check('navigation sets lateral / forward / back data-nav-dir and clears it after finish',
        toWork?.dir === 'lateral' && toFolder?.dir === 'forward' && backFromFolder?.dir === 'back' && dirs.afterDir === null, dirs);
      t.check('world-banner is scoped to hub<->folder and never leaks onto folder->work or at rest',
        !dirs.restBanner && !folderToWork?.oldBanner && !folderToWork?.newBanner && !dirs.afterBanner, dirs);

      // 2. Back navigation restores saved scroll position; forward opens at top.
      await b.eval(`await go('hub'); return 1`);
      await sleep(500);
      const backScroll = await b.eval(`return (async () => {
        const sc = pageScroller();
        sc.scrollTop = 420;
        const y0 = sc.scrollTop;
        await go('folder', S.projects[0].cwd);
        await new Promise(r => setTimeout(r, 320));
        const yFolder = pageScrollY();
        goBackPage();
        await new Promise(r => setTimeout(r, 350));
        const yBack = pageScrollY();
        return { y0, yFolder, yBack };
      })()`);
      t.check('forward navigation opens at top and Back restores previous scroll position',
        backScroll.y0 >= 300 && backScroll.yFolder === 0 && Math.abs(backScroll.yBack - backScroll.y0) <= 6, backScroll);

      // 3. Optimistic instant chat open (before /api/chat/open resolves) + GPU transform open (no clip-path).
      const optOpen = await b.eval(`return (async () => {
        const origApi = api;
        let release;
        const gate = new Promise(r => { release = r; });
        const animProps = [];
        const origAnim = Element.prototype.animate;
        Element.prototype.animate = function(kf, opts) {
          if (this.id === 'chat') animProps.push(JSON.stringify(kf));
          return origAnim.call(this, kf, opts);
        };
        api = async (url, body) => {
          if (url === '/api/chat/open') await gate;
          return origApi(url, body);
        };
        try {
          const p = ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
          await new Promise(r => setTimeout(r, 50));
          const chat = document.getElementById('chat');
          const early = {
            shown: !chat.hidden,
            title: document.getElementById('cTitle')?.textContent || '',
            usedClipPath: animProps.some(s => /clipPath/i.test(s)),
            usedTransform: animProps.some(s => /transform/i.test(s)),
          };
          release();
          await p;
          return early;
        } finally {
          api = origApi;
          Element.prototype.animate = origAnim;
        }
      })()`);
      t.check('chat opens optimistically with title before /api/chat/open finishes and uses GPU transform instead of clip-path',
        optOpen.shown && optOpen.title.length > 0 && !optOpen.usedClipPath && optOpen.usedTransform, optOpen);

      // 4. Close animation + immediate interactivity + in-place hub patch (no #v6Launch teardown)
      //    + synchronous hide when motion is off.
      await b.eval(`ChatUI.close(true); return 1`);
      await sleep(300);
      await b.eval(`await go('hub'); return 1`);
      await sleep(500);
      const closeCheck = await b.eval(`return (async () => {
        const sc = pageScroller();
        sc.scrollTop = 280;
        const y0 = sc.scrollTop;
        const launchBefore = document.getElementById('v6Launch');
        await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
        await new Promise(r => setTimeout(r, 400));
        ChatUI.close();
        const rightAfter = {
          isOpen: ChatUI.isOpen(),
          pageInert: document.getElementById('page').inert,
          closing: document.getElementById('chat').classList.contains('closing'),
        };
        await new Promise(r => setTimeout(r, 500));
        const settled = {
          hidden: document.getElementById('chat').hidden,
          sameLaunch: !!launchBefore && document.getElementById('v6Launch') === launchBefore,
          yAfter: pageScrollY(),
        };
        // Reduced motion: close hides synchronously
        Local.motion = false; applyMotion();
        await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
        await new Promise(r => setTimeout(r, 300));
        ChatUI.close();
        const syncHidden = document.getElementById('chat').hidden;
        Local.motion = true; applyMotion();
        return { y0, rightAfter, settled, syncHidden };
      })()`);
      t.check('closing chat plays exit transition, releases page immediately, patches hub in place, and hides synchronously with motion off',
        !closeCheck.rightAfter.isOpen && !closeCheck.rightAfter.pageInert && closeCheck.rightAfter.closing
        && closeCheck.settled.hidden && closeCheck.settled.sameLaunch
        && Math.abs(closeCheck.settled.yAfter - closeCheck.y0) <= 6 && closeCheck.syncHidden, closeCheck);

      // 5. Failed optimistic open rolls back cleanly (does not leave blank chat stuck open).
      const failRollback = await b.eval(`return (async () => {
        const origApi = api;
        api = async (url, body) => {
          if (url === '/api/chat/open') { const e = new Error('Signed out'); e.reason = 'codex-signin'; throw e; }
          return origApi(url, body);
        };
        try {
          await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
          await new Promise(r => setTimeout(r, 60));
          return { hidden: document.getElementById('chat').hidden, isOpen: ChatUI.isOpen() };
        } finally {
          api = origApi;
        }
      })()`);
      t.check('failed optimistic chat open rolls back cleanly to hidden',
        failRollback.hidden && !failRollback.isOpen, failRollback);

      // 6. Active Now hover & Alt-key prefetch warm HistAhead.
      const prefetchCheck = await b.eval(`return (async () => {
        HistAhead.clear();
        S.navFold.delete('open'); renderNav();
        const row = document.querySelector('#nav .nav-chat[data-navopen]');
        if (row) row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
        await new Promise(r => setTimeout(r, 260));
        const afterHover = HistAhead.size;
        HistAhead.clear();
        await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
        await new Promise(r => setTimeout(r, 400));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true, bubbles: true }));
        await new Promise(r => setTimeout(r, 80));
        const afterAlt = HistAhead.size;
        ChatUI.close(true);
        return { hasRow: !!row, afterHover, afterAlt };
      })()`);
      t.check('hovering Active Now row and pressing Alt in a chat warm HistAhead prefetch',
        prefetchCheck.hasRow && prefetchCheck.afterHover >= 1 && prefetchCheck.afterAlt >= 1, prefetchCheck);

      await b.eval(`V6.set(false); return 1`);
    },
  },
  {
    name: 'nav motion phase 3',
    async run(t) {
      const { responder } = require('./work.ui');
      const b = await t.open({ width: 1440, height: 900, respond: responder() });
      await sleep(700);
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); V6.set(true); go('hub'); return 1`);
      await sleep(800);

      // 1. Native popover menu & desktop overlays use allow-discrete GPU transitions (no legacy .pop reflow).
      const overlayCheck = await b.eval(`return (async () => {
        const anchor = document.getElementById('setupBtn');
        showMenu(anchor, [{ label: 'One', run: () => {} }, { label: 'Two', run: () => {} }]);
        const m = document.getElementById('menu');
        const ms = getComputedStyle(m);
        const menuOpen = {
          hasPop: m.classList.contains('pop'),
          prop: ms.transitionProperty,
          beh: ms.transitionBehavior || '',
        };
        closeMenu();
        const menuClosedSync = m.hidden;
        const pal = document.getElementById('palette');
        const drw = document.getElementById('drawer');
        const pop = document.getElementById('acctPop');
        const props = {
          pal: getComputedStyle(pal).transitionProperty,
          drw: getComputedStyle(drw).transitionProperty,
          pop: getComputedStyle(pop).transitionProperty,
        };
        return { menuOpen, menuClosedSync, props };
      })()`);
      t.check('menus drop forced-reflow .pop and overlays use allow-discrete opacity/transform transitions',
        !overlayCheck.menuOpen.hasPop
        && /opacity/.test(overlayCheck.menuOpen.prop) && /transform/.test(overlayCheck.menuOpen.prop)
        && overlayCheck.menuClosedSync
        && /opacity/.test(overlayCheck.props.pal)
        && /transform/.test(overlayCheck.props.drw)
        && /opacity/.test(overlayCheck.props.pop), overlayCheck);

      // 2. Command Palette memoizes corpus while open + plays directional slide on sub-page open/back.
      const palCheck = await b.eval(`return (async () => {
        openPalette();
        const c0 = Pal.corpus;
        const input = document.getElementById('palQ');
        input.value = 'ch'; input.dispatchEvent(new Event('input', { bubbles: true }));
        const c1 = Pal.corpus;
        input.value = 'change theme'; input.dispatchEvent(new Event('input', { bubbles: true }));
        const c2 = Pal.corpus;
        const themeItem = Pal.items.find(x => x.page && /theme/i.test(x.t));
        let inDir = null, outDir = null;
        if (themeItem) {
          openPage(themeItem);
          inDir = document.getElementById('palList').dataset.palDir || null;
          palBack();
          outDir = document.getElementById('palList').dataset.palDir || null;
        }
        closePalette();
        const cleared = Pal.corpus === null;
        return { reused: !!c0 && c0 === c1 && c1 === c2, inDir, outDir, cleared };
      })()`);
      t.check('command palette memoizes candidate corpus across keystrokes and sets directional sub-page state',
        palCheck.reused && palCheck.inDir === 'in' && palCheck.outDir === 'out' && palCheck.cleared, palCheck);

      // 3. Your work patches results & inspector in place without wiping header or search input.
      await b.eval(`await go('work'); return 1`);
      await sleep(900);
      const workPatch = await b.eval(`return (async () => {
        const hdr = document.querySelector('.wk-header');
        const search = document.getElementById('wkSearch');
        const prsBtn = document.querySelector('.wk-filters [data-value="prs"]');
        if (prsBtn) prsBtn.click();
        await new Promise(r => setTimeout(r, 80));
        const sameAfterFilter = !!hdr && document.querySelector('.wk-header') === hdr && document.getElementById('wkSearch') === search;
        const row = document.querySelector('.wk-row[data-key]');
        if (row) row.click();
        await new Promise(r => setTimeout(r, 120));
        const sameAfterSelect = document.querySelector('.wk-header') === hdr && document.getElementById('wkSearch') === search && document.querySelector('.wk-content')?.classList.contains('has-selection');
        const wasFocus = document.querySelector('.wk-content')?.classList.contains('detail-focus');
        const exp = document.querySelector('[data-wk="expand-detail"]');
        if (exp) exp.click();
        await new Promise(r => setTimeout(r, 80));
        const sameAfterExpand = !!exp && document.querySelector('.wk-header') === hdr && document.querySelector('.wk-content')?.classList.contains('detail-focus') === !wasFocus;
        const cls = document.querySelector('[data-wk="close-detail"]');
        if (cls) cls.click();
        await new Promise(r => setTimeout(r, 80));
        const sameAfterClose = document.querySelector('.wk-header') === hdr && !document.querySelector('.wk-content')?.classList.contains('has-selection');
        return { hasRow: !!row, sameAfterFilter, sameAfterSelect, sameAfterExpand, sameAfterClose };
      })()`);
      t.check('Your work patches filters, selection, expand and close without rebuilding header/search DOM',
        workPatch.hasRow && workPatch.sameAfterFilter && workPatch.sameAfterSelect && workPatch.sameAfterExpand && workPatch.sameAfterClose, workPatch);

      // 4. Unified GPU transform-only sliding tab indicators on Skills and Project pages.
      await b.eval(`await go('skills'); return 1`);
      await sleep(700);
      const skillsCheck = await b.eval(`return (async () => {
        const hd = document.querySelector('.sk-hd');
        const ind = document.querySelector('.sk-seg-ind');
        const tp = ind ? getComputedStyle(ind).transitionProperty : '';
        const disc = document.querySelector('[data-sk-tab="discover"]');
        if (disc) disc.click();
        await new Promise(r => setTimeout(r, 100));
        return {
          hasInd: !!ind,
          tp,
          transformOnly: !!tp && !/\\b(width|height|all)\\b/.test(tp),
          sameHd: !!hd && document.querySelector('.sk-hd') === hd,
          sameInd: !!ind && document.querySelector('.sk-seg-ind') === ind,
          tabChanged: document.querySelector('.sk')?.dataset.tab === 'discover',
        };
      })()`);
      t.check('Skills tab switch keeps header/indicator mounted and animates GPU transform only',
        skillsCheck.hasInd && skillsCheck.transformOnly && skillsCheck.sameHd && skillsCheck.sameInd && skillsCheck.tabChanged, skillsCheck);

      await b.eval(`await go('folder', S.projects[0].cwd); return 1`);
      await sleep(700);
      const projectTabCheck = await b.eval(`return (async () => {
        const ind = document.querySelector('.wtabs .wt-ind');
        const t0 = ind ? ind.style.transform : '';
        const tp = ind ? getComputedStyle(ind).transitionProperty : '';
        const docs = document.querySelector('.wtabs [data-wtab="docs"]');
        if (docs) docs.click();
        await new Promise(r => setTimeout(r, 80));
        const t1 = ind ? ind.style.transform : '';
        return {
          hasInd: !!ind,
          tp,
          transformOnly: !!tp && /transform/.test(tp) && !/\\b(width|height|all)\\b/.test(tp),
          moved: !!t0 && !!t1 && t0 !== t1,
        };
      })()`);
      t.check('Project tabs use a GPU transform-only sliding ink indicator',
        projectTabCheck.hasInd && projectTabCheck.transformOnly && projectTabCheck.moved, projectTabCheck);

      // 5. V6 sidebar collapse transitions smoothly and mobile nav/rail avoid box-shadow transitions.
      const shellAnim = await b.eval(`return {
        pageTp: getComputedStyle(document.getElementById('page')).transitionProperty,
        navTp: getComputedStyle(document.getElementById('nav')).transitionProperty,
      }`);
      t.check('V6 desktop shell animates sidebar collapse smoothly',
        /margin-left/.test(shellAnim.pageTp) && /transform/.test(shellAnim.navTp), shellAnim);

      const mobile = await t.open({ width: 412, height: 844, mobile: true });
      await sleep(500);
      const mobCheck = await mobile.eval(`return {
        navTp: getComputedStyle(document.getElementById('nav')).transitionProperty,
        railTp: getComputedStyle(document.getElementById('cRail')).transitionProperty,
        backTp: getComputedStyle(document.getElementById('navBack')).transitionProperty,
      }`);
      t.check('mobile nav/rail avoid box-shadow transition and nav-back fades opacity',
        !/box-shadow/.test(mobCheck.navTp) && !/box-shadow/.test(mobCheck.railTp) && /opacity/.test(mobCheck.backTp), mobCheck);

      await b.eval(`V6.set(false); return 1`);
    },
  },
  {
    name: 'nav motion phase 4',
    async run(t) {
      const { responder } = require('./work.ui');
      const b = await t.open({ width: 1440, height: 900, respond: responder() });
      await sleep(700);
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); V6.set(true); go('hub'); return 1`);
      await sleep(800);

      // 1. Command Palette floating highlight pill glides smoothly across arrow-key selection.
      const palHl = await b.eval(`return (async () => {
        openPalette();
        await new Promise(r => setTimeout(r, 80));
        const list = document.getElementById('palList');
        const hl = list && list.querySelector(':scope > .pal-hl');
        const t0 = hl ? hl.style.transform : '';
        selectPal(1);
        const t1 = hl ? hl.style.transform : '';
        selectPal(2);
        const t2 = hl ? hl.style.transform : '';
        const tp = hl ? getComputedStyle(hl).transitionProperty : '';
        closePalette();
        return { hasHl: !!hl, hasCls: !!list?.classList.contains('has-hl'), t0, t1, t2, tp };
      })()`);
      t.check('command palette renders a gliding .pal-hl selection pill that tracks arrow selection via GPU transform',
        palHl.hasHl && palHl.hasCls && palHl.t0 !== palHl.t1 && palHl.t1 !== palHl.t2 && /transform/.test(palHl.tp), palHl);

      // 2. Hub floating section bar has a gliding .hj-ind pill and Work tabs have GPU .wk-ind underlines.
      const hubJump = await b.eval(`return (async () => {
        const bar = document.getElementById('hubJump');
        const btns = [...(bar?.querySelectorAll('.hj[data-jump]') || [])];
        if (btns[0]) { for (const x of btns) x.removeAttribute('aria-current'); btns[0].setAttribute('aria-current', 'true'); syncJumpInd(false); }
        const ind = bar?.querySelector(':scope > .hj-ind');
        const l0 = ind ? ind.style.left : '';
        if (btns.length > 1) { btns[0].removeAttribute('aria-current'); btns[1].setAttribute('aria-current', 'true'); syncJumpInd(true); }
        const l1 = ind ? ind.style.left : '';
        return { hasInd: !!ind, hasCls: !!bar?.classList.contains('has-ind'), count: btns.length, l0, l1 };
      })()`);
      t.check('hub floating section bar renders a gliding .hj-ind indicator pill',
        hubJump.hasInd && hubJump.hasCls && (hubJump.count < 2 || hubJump.l0 !== hubJump.l1), hubJump);

      // 3. Silk-gliding Active Now hover peek uses GPU translate3d (--py) instead of layout top snaps.
      const peekRows = await b.eval(`S.navFold.delete('open'); renderNav();
        const rows = [...document.querySelectorAll('#nav .nav-chat[data-navopen]')].slice(0, 2);
        if (rows[0]) rows[0].scrollIntoView({ block: 'start' });
        return rows.map(el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });`);
      let peekGlide = { rows: peekRows.length };
      if (peekRows.length >= 1) {
        await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: peekRows[0].x, y: peekRows[0].y });
        await sleep(550);
        const p0 = await b.eval(`const c = document.querySelector('.v6-peek'); return c ? { on: c.classList.contains('on'), py: c.style.getPropertyValue('--py'), top: c.style.top } : null`);
        let p1 = p0;
        if (peekRows.length >= 2) {
          await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: peekRows[1].x, y: peekRows[1].y });
          await sleep(180);
          p1 = await b.eval(`const c = document.querySelector('.v6-peek'); return c ? { on: c.classList.contains('on'), py: c.style.getPropertyValue('--py'), top: c.style.top } : null`);
        }
        await b.eval(`V6Peek.hide(); return 1`);
        peekGlide = { rows: peekRows.length, hasCard: !!p0, on: !!p0?.on, py0: p0?.py || '', py1: p1?.py || '', topEmpty: !p0?.top || p0.top === '0px' };
      }
      t.check('Active Now hover peek glides vertically via GPU --py transform variable',
        peekGlide.hasCard && peekGlide.on && !!peekGlide.py0 && peekGlide.topEmpty && (peekGlide.rows < 2 || peekGlide.py0 !== peekGlide.py1), peekGlide);

      // 4. Directional tab cross-glides on Project, Skills and Work (plus Work .wk-ind sliding underline).
      await b.eval(`await go('folder', S.projects[0].cwd); return 1`);
      await sleep(700);
      const projGlide = await b.eval(`return (async () => {
        const docs = document.querySelector('.wtabs [data-wtab="docs"]');
        if (docs) docs.click();
        const fwd = document.getElementById('wpBody')?.dataset.tabDir || null;
        const chats = document.querySelector('.wtabs [data-wtab="chats"]');
        if (chats) chats.click();
        const back = document.getElementById('wpBody')?.dataset.tabDir || null;
        return { fwd, back };
      })()`);
      t.check('Project tab switches set directional data-tab-dir fwd/back for cross-glide',
        projGlide.fwd === 'fwd' && projGlide.back === 'back', projGlide);

      await b.eval(`await go('work'); return 1`);
      await sleep(900);
      const workInd = await b.eval(`return (async () => {
        const bar = document.querySelector('.wk-filters');
        const ind = bar?.querySelector(':scope > .wk-ind');
        const t0 = ind ? ind.style.transform : '';
        const prs = bar?.querySelector('[data-value="prs"]');
        if (prs) prs.click();
        await new Promise(r => setTimeout(r, 80));
        const t1 = ind ? ind.style.transform : '';
        const resDir = document.getElementById('wkResults')?.dataset.tabDir || null;
        return { hasInd: !!ind, moved: !!t0 && !!t1 && t0 !== t1, resDir };
      })()`);
      t.check('Your work filter bar has a GPU .wk-ind sliding underline and directional results glide',
        workInd.hasInd && workInd.moved && workInd.resDir === 'fwd', workInd);

      // 5. Chat: directional cross-glide on switch, scroll-linked .c-head.scrolled, smooth #cJump & GPU working ribbon,
      //    plus smooth <details> disclosure CSS and lightbox allow-discrete fade.
      const chatFluid = await b.eval(`return (async () => {
        await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
        await new Promise(r => setTimeout(r, 450));
        const chat = document.getElementById('chat');
        const head = chat.querySelector('.c-head');
        const jump = document.getElementById('cJump');
        const lb = document.getElementById('cLight');
        // Test scroll-linked header shadow class
        const sc = document.getElementById('cScroll');
        sc.scrollTop = 0; sc.dispatchEvent(new Event('scroll'));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const topScrolled = head.classList.contains('scrolled');
        // Add tall spacer briefly to guarantee scrollable range if short
        const feed = document.getElementById('cFeed');
        const sp = document.createElement('div'); sp.style.height = '1400px'; feed.appendChild(sp);
        sc.scrollTop = 120; sc.dispatchEvent(new Event('scroll'));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const downScrolled = head.classList.contains('scrolled');
        sp.remove();
        // Check multi-provider working ribbon & GPU transform animation
        chat.classList.add('is-working', 'gemini-working');
        const ribbonAnim = getComputedStyle(chat.querySelector('.c-dock'), '::before').animationName;
        chat.classList.remove('is-working', 'gemini-working');
        // Check smooth #cJump and #lightbox transitions
        const jumpTp = getComputedStyle(jump).transitionProperty;
        const lbTp = getComputedStyle(lb).transitionProperty;
        // Check directional chat switch via openKey / railOpen
        const openList = railOpen();
        let switchDir = null;
        if (openList.length >= 2) {
          const other = openList.find(x => !isViewing(x));
          if (other) {
            await ChatUI.openKey(other.key);
            switchDir = document.getElementById('cFeed')?.dataset.chatDir || null;
          }
        }
        ChatUI.close(true);
        return { topScrolled, downScrolled, ribbonAnim, jumpTp, lbTp, openCount: openList.length, switchDir };
      })()`);
      t.check('chat adds scroll-linked header elevation, GPU working ribbon, smooth jump/lightbox fades, and directional chat switch',
        !chatFluid.topScrolled && chatFluid.downScrolled
        && /work-glide/.test(chatFluid.ribbonAnim)
        && /transform/.test(chatFluid.jumpTp) && /opacity/.test(chatFluid.jumpTp)
        && /opacity/.test(chatFluid.lbTp)
        && (chatFluid.openCount < 2 || chatFluid.switchDir === 'down' || chatFluid.switchDir === 'up'), chatFluid);

      // 6. Reduced motion disables Phase 4 transitions cleanly.
      const reduced = await b.eval(`return (async () => {
        Local.motion = false; applyMotion();
        const lbTp = getComputedStyle(document.getElementById('cLight')).transitionProperty;
        const jumpTp = getComputedStyle(document.getElementById('cJump')).transitionProperty;
        Local.motion = true; applyMotion();
        return { lbTp, jumpTp };
      })()`);
      t.check('turning off motion cleanly disables Phase 4 overlay/jump transitions',
        reduced.lbTp === 'none' && reduced.jumpTp === 'none', reduced);

      await b.eval(`V6.set(false); return 1`);
    },
  },
  {
    name: 'nav motion phase 5',
    async run(t) {
      const { responder } = require('./work.ui');
      const b = await t.open({ width: 1440, height: 900, respond: responder() });
      await sleep(700);
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); V6.set(true); go('hub'); return 1`);
      await sleep(800);

      // 1. Spatial depth parallax on chat open/close: #page animates Z-depth scale/dim on open and rises back on close.
      const depthCheck = await b.eval(`return (async () => {
        const pgAnims = [];
        const origAnim = Element.prototype.animate;
        Element.prototype.animate = function(kf, opts) {
          if (this.id === 'page') pgAnims.push(JSON.stringify(kf));
          return origAnim.call(this, kf, opts);
        };
        try {
          await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
          await new Promise(r => setTimeout(r, 340));
          const pg = document.getElementById('page');
          const openOpacity = parseFloat(getComputedStyle(pg).opacity);
          const openTransformSettled = getComputedStyle(pg).transform;
          ChatUI.close();
          await new Promise(r => setTimeout(r, 340));
          const closedStyle = getComputedStyle(pg);
          return {
            pgAnims,
            hadOpenScale: pgAnims.some(s => s.includes('scale(.972)')),
            hadCloseRise: pgAnims.length >= 2 && pgAnims[pgAnims.length - 1].includes('scale(1)'),
            openOpacity,
            openTransformSettled,
            closedTransform: closedStyle.transform,
            closedOpacity: parseFloat(closedStyle.opacity),
          };
        } finally {
          Element.prototype.animate = origAnim;
        }
      })()`);
      t.check('opening a chat recedes #page in Z-depth and closing returns it to full scale and opacity',
        depthCheck.hadOpenScale && depthCheck.hadCloseRise && depthCheck.openOpacity < 0.9
        && depthCheck.openTransformSettled === 'none'
        && depthCheck.closedTransform === 'none' && depthCheck.closedOpacity >= 0.99, depthCheck);

      // 2. Seamless ghost cross-dissolve between two open chats (zero blank void, zero duplicated IDs, clean teardown)
      //    + Active Now sidebar gliding .v6-sec-ind pill + living assistant top aura.
      const swapCheck = await b.eval(`return (async () => {
        S.navFold.delete('open'); renderNav();
        const openList = railOpen();
        if (openList.length < 2) return { openCount: openList.length };
        await ChatUI.openKey(openList[0].key);
        await new Promise(r => setTimeout(r, 420));
        const scroll = document.querySelector('#nav .nav-scroll');
        const ind0 = scroll?.querySelector(':scope > .v6-sec-ind');
        const t0 = ind0 ? ind0.style.transform : '';
        const origApi = api;
        let release;
        const gate = new Promise(r => { release = r; });
        const feedAnims = [];
        const origAnim = Element.prototype.animate;
        Element.prototype.animate = function(kf, opts) {
          if (this.id === 'cScroll' || this.classList.contains('c-ghost')) feedAnims.push(this.id || 'c-ghost');
          return origAnim.call(this, kf, opts);
        };
        api = async (url, body) => {
          if (url === '/api/chat/attach') await gate;
          return origApi(url, body);
        };
        try {
          const p = ChatUI.openKey(openList[1].key);
          await new Promise(r => setTimeout(r, 60));
          const ghost = document.querySelector('.c-main > .c-ghost');
          const mid = {
            hasGhost: !!ghost,
            ghostOutsideFeed: !!ghost && !document.getElementById('cFeed').contains(ghost),
            ghostHasIds: !!ghost && ghost.querySelectorAll('[id]').length > 0,
            swapping: document.getElementById('chat').classList.contains('chat-swapping'),
          };
          release();
          await p;
          await new Promise(r => setTimeout(r, 420));
          const ind1 = scroll?.querySelector(':scope > .v6-sec-ind');
          const t1 = ind1 ? ind1.style.transform : '';
          const afterGhost = document.querySelector('.c-main > .c-ghost');
          const auraBg = getComputedStyle(document.querySelector('#chat .c-main'), '::before').backgroundImage;
          ChatUI.close(true);
          return { openCount: openList.length, mid, ghostRemoved: !afterGhost, swappingCleared: !document.getElementById('chat').classList.contains('chat-swapping'), feedAnims, hasSecInd: !!ind1, movedSecInd: !!t0 && !!t1 && t0 !== t1, auraBg };
        } finally {
          api = origApi;
          Element.prototype.animate = origAnim;
        }
      })()`);
      t.check('switching chats mounts an isolated .c-ghost cross-dissolve with zero leaked IDs and animates old-out / new-in simultaneously',
        swapCheck.openCount >= 2 && swapCheck.mid?.hasGhost && swapCheck.mid?.ghostOutsideFeed && !swapCheck.mid?.ghostHasIds
        && swapCheck.mid?.swapping && swapCheck.ghostRemoved && swapCheck.swappingCleared
        && swapCheck.feedAnims.includes('c-ghost') && swapCheck.feedAnims.includes('cScroll'), swapCheck);
      t.check('Active Now sidebar renders a gliding .v6-sec-ind pill and .c-main shows an assistant-tinted top aura',
        swapCheck.hasSecInd && swapCheck.movedSecInd && /gradient/i.test(swapCheck.auraBg || ''), swapCheck);

      // 3. Reduced motion skips ghost creation and #page Z-recede cleanly.
      const noMotion = await b.eval(`return (async () => {
        Local.motion = false; applyMotion();
        const openList = railOpen();
        await ChatUI.openKey(openList[0].key);
        await new Promise(r => setTimeout(r, 150));
        const pgT = getComputedStyle(document.getElementById('page')).transform;
        await ChatUI.openKey(openList[1].key);
        const ghost = document.querySelector('.c-main > .c-ghost');
        ChatUI.close(true);
        Local.motion = true; applyMotion();
        return { pgT, hasGhost: !!ghost };
      })()`);
      t.check('turning off motion cleanly disables #page Z-recede and chat ghost overlay',
        noMotion.pgT === 'none' && !noMotion.hasGhost, noMotion);

      await b.eval(`V6.set(false); return 1`);
    },
  },
  {
    // Ryan's themes, Imperial and Rebel (data-family="saga"), look and move exactly as in 6.20.0: none of the newer
    // motion above reaches them (no ghost or fade when switching chats, no close fade, no page dim, no gliding pills).
    name: 'nav motion saga',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(700);
      for (const theme of ['imperial', 'rebel']) {
        await b.eval(`Look.set({ theme: '${theme}', mode: 'dark' }); Local.motion = true; applyMotion(); await go('hub'); return 1`);
        await sleep(700);
        const r = await b.eval(`return (async () => {
          const wait = ms => new Promise(res => setTimeout(res, ms));
          const anims = [];
          const origAnim = Element.prototype.animate;
          Element.prototype.animate = function(kf, opts) {
            anims.push((this.id || String(this.className || this.tagName)) + ' ' + JSON.stringify(kf));
            return origAnim.call(this, kf, opts);
          };
          const origApi = api;
          const chat = document.getElementById('chat');
          const out = { saga: sagaLook(), motion: document.body.classList.contains('motion') };
          try {
            // Opening a chat: only 6.20.0's grow (a clip-path), never a slide or scale, and nothing on the page behind.
            await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
            await wait(300);
            out.openAnims = anims.splice(0).filter(a => /^(chat|page|cScroll) |^c-head|^c-dock/.test(a) && !/clipPath/.test(a));
            out.pageOpacity = getComputedStyle(document.getElementById('page')).opacity;
            out.aura = getComputedStyle(chat.querySelector('.c-main'), '::before').content;
            out.headZ = getComputedStyle(chat.querySelector('.c-head')).zIndex;
            chat.classList.add('is-working');
            out.ribbon = getComputedStyle(chat.querySelector('.c-dock'), '::before').animationName;
            chat.classList.remove('is-working');

            // Switching between two open chats: the header stays the old chat's until the new one is in, with no
            // ghost, no fade class and no animation on the feed, title or crest.
            S.navFold.delete('open'); renderNav();
            const list = railOpen();
            out.openCount = list.length;
            if (list.length >= 2) {
              await ChatUI.openKey(list[0].key);
              await wait(300);
              anims.splice(0);
              const titleBefore = document.getElementById('cTitle').textContent;
              let release; const gate = new Promise(res => { release = res; });
              api = async (url, body) => { if (url === '/api/chat/attach') await gate; return origApi(url, body); };
              const p = ChatUI.openKey(list[1].key);
              await wait(60);
              out.mid = {
                ghost: !!document.querySelector('.c-ghost'),
                swapping: chat.classList.contains('chat-swapping'),
                feedSwitching: document.getElementById('cFeed').classList.contains('feed-switching'),
                titleKept: document.getElementById('cTitle').textContent === titleBefore,
              };
              release(); await p; await wait(400);
              api = origApi;
              out.switchAnims = anims.splice(0).filter(a => /cScroll|c-ghost|c-tt|cCrest|page/.test(a));
            }

            // Closing: hidden at once, no fade class, and nothing animates.
            ChatUI.close();
            out.closed = { hidden: chat.hidden, closing: chat.classList.contains('closing') };
            await wait(300);
            out.closeAnims = anims.splice(0).filter(a => /chat|page/.test(a));

            // Changing page: no cascade on the new page's rows; a project keeps its tabs' own underline.
            await go('recent'); await wait(400);
            out.pageAnims = anims.splice(0).filter(a => /row|world/.test(a));
            const proj = S.projects.find(x => x.sessions.length) || S.projects[0];
            await go('folder', proj.cwd); await wait(400);
            out.wtInd = !!document.querySelector('#wpBar .wt-ind');
            out.bannerName = document.querySelector('#wpHero .wp-art')?.style.viewTransitionName || '';
            await go('hub'); await wait(300);

            // Ctrl K: no gliding pill; the box rises in as before.
            openPalette(); await wait(50);
            out.palHl = !!document.querySelector('#palList .pal-hl');
            out.palBox = getComputedStyle(document.querySelector('#palette .pal-box')).animationName;
            closePalette();

            // A menu grows in by its "pop" class, as before.
            showMenu(document.getElementById('seek'), [{ label: 'One', run() {} }, { label: 'Two', run() {} }]);
            await wait(30);
            const m = document.getElementById('menu');
            out.menu = { pop: m.classList.contains('pop'), anim: getComputedStyle(m).animationName };
            closeMenu();
            return out;
          } finally {
            api = origApi;
            Element.prototype.animate = origAnim;
            if (!chat.hidden) ChatUI.close(true);
          }
        })()`);
        t.check(`${theme}: it's the saga look with animations on`, r.saga && r.motion, r);
        t.check(`${theme}: opening a chat uses 6.20.0's grow only, with no page dim or chat-pane aura`,
          !r.openAnims.length && r.pageOpacity === '1' && r.aura === 'none' && r.headZ === 'auto', r);
        t.check(`${theme}: the working band is 6.20.0's full-width sweep`, r.ribbon === 'work-sweep', r);
        t.check(`${theme}: switching chats keeps the header until the chat is in, with no ghost, fade or feed animation`,
          r.openCount >= 2 && !r.mid.ghost && !r.mid.swapping && !r.mid.feedSwitching && r.mid.titleKept && !r.switchAnims.length, r);
        t.check(`${theme}: closing a chat hides it at once, with no fade`,
          r.closed.hidden && !r.closed.closing && !r.closeAnims.length, r);
        t.check(`${theme}: changing page runs no row cascade, and a project keeps its tabs' underline and banner name`,
          !r.pageAnims.length && !r.wtInd && r.bannerName === 'world-banner', r);
        t.check(`${theme}: Ctrl K shows no gliding pill and the box rises in`, !r.palHl && r.palBox === 'rise', r);
        t.check(`${theme}: menus grow in by the pop class`, r.menu.pop && r.menu.anim === 'menu-in', r);
      }
      await b.eval(`Look.set({ theme: 'crimson' }); return 1`);
    },
  },
];
