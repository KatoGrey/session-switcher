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
  {
    // Switching chats shows the next chat's header at once, before it has opened. These checks keep that safe: nothing
    // can be sent while the switch is waiting, and a switch that fails or is overtaken puts everything back.
    // (No look is forced here: it runs in whichever look the run starts in.)
    name: 'nav motion switch safety',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(700);
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); go('hub'); return 1`);
      await sleep(800);
      // The stand-in server answers every reattach with the same chat: here each open chat reattaches as itself.
      await b.eval(`const raw = api;
        api = async (url, body) => {
          const r = await raw(url, body);
          const act = url === '/api/chat/attach' && body && r && r.key !== body.key ? findActivity(body.key) : null;
          return act ? { ...r, key: act.key, sessionId: act.sessionId, provider: act.provider || 'claude', title: act.title, folder: act.folder, cwd: act.cwd, accountId: act.accountId, accountName: act.accountName, companionKey: null, companionThread: null, crew: null, mate: null, parentKey: null } : r;
        };
        return 1`);
      const helpers = `
        const chat = $c('chat');
        const marks = () => [...document.querySelectorAll('#nav .nav-chat[aria-current="true"]')].map(x => x.dataset.navopen || x.dataset.navchat);
        const snap = () => ({ key: C.key, title: $c('cTitle').textContent, folder: $c('cFolder').textContent, crest: $c('cCrest').innerHTML, acct: $c('cAcct').innerHTML, acctHidden: $c('cAcct').hidden,
          codex: chat.classList.contains('codex'), cursor: chat.classList.contains('cursor'), gemini: chat.classList.contains('gemini'), marks: marks() });
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const gate = () => { let open; const p = new Promise(r => { open = r; }); return { p, open }; };
        const locked = () => !!chat.querySelector('.c-dock').inert;
      `;

      // 1. A switch to a chat that can't open (a signed-out Codex chat) puts back the header, the provider colours, the
      //    account and the sidebar mark exactly, and nothing could be sent while it was waiting.
      const failed = await b.eval(`return (async () => {
        ${helpers}
        S.navFold.delete('open'); S.navFold.delete('focus');
        const list = railOpen();
        if (list.length < 2) return { count: list.length };
        const A = list[0], B = list[1];
        S.focused.set(String(A.sessionId).toLowerCase(), A.sessionId); renderNav();   // A is in "In focus", B in "Active now"
        await ChatUI.openKey(A.key);
        await wait(450);
        // (The sidebar drawn afresh from what is open, so the mark compared is the real one.)
        for (const sec of document.querySelectorAll('#nav .nav-sec')) sec._h = null; $('nav')._focusH = null; renderNav();
        const before = snap();
        const was = { provider: B.provider, accountId: B.accountId, accountName: B.accountName, title: B.title };
        Object.assign(B, { provider: 'codex', accountId: 'codex', accountName: 'Codex', title: 'Signed-out Codex chat' });
        const origApi = api, g = gate();
        let sent = 0;
        api = async (url, body) => {
          if (url === '/api/chat/send') { sent++; return {}; }
          if (url === '/api/chat/attach' && body && body.key === B.key) { await g.p; const e = new Error('Codex is signed out'); e.reason = 'codex-signin'; throw e; }
          return origApi(url, body);
        };
        try {
          const p = ChatUI.openKey(B.key).catch(e => e);
          await wait(40);
          const mid = { ...snap(), locked: locked() };
          const typed = $c('cText').value;
          $c('cText').value = 'Not for this chat';
          await sendMessage();
          $c('cText').value = typed;
          g.open(); await p; await wait(80);
          const after = { ...snap(), locked: locked(), ghost: !!document.querySelector('.c-main > .c-ghost'), swapping: chat.classList.contains('chat-swapping'), dim: $c('cFeed').classList.contains('feed-switching') };
          const diffs = Object.keys(before).filter(k => !same(before[k], after[k])).map(k => ({ k, before: before[k], after: after[k] }));
          return { diffs, count: list.length, mid: { title: mid.title, codex: mid.codex, locked: mid.locked, marks: mid.marks }, sent, after: { key: after.key, locked: after.locked, ghost: after.ghost, swapping: after.swapping, dim: after.dim }, aKey: A.key, bKey: B.key };
        } finally {
          api = origApi; Object.assign(B, was);
          S.focused.delete(String(A.sessionId).toLowerCase()); renderNav();
        }
      })()`);
      t.check('while a switch waits, the header shows the next chat, only its row is marked, and the message box is locked',
        failed.count >= 2 && failed.mid.title === 'Signed-out Codex chat' && failed.mid.codex && failed.mid.locked
        && failed.mid.marks.length === 1 && failed.mid.marks[0] === failed.bKey, failed);
      t.check('nothing can be sent while a switch waits',
        failed.sent === 0, failed);
      t.check('a switch that fails puts back the header, provider colours, account and sidebar mark exactly, and unlocks the message box',
        failed.after && failed.after.key === failed.aKey && failed.diffs.length === 0
        && !failed.after.locked && !failed.after.ghost && !failed.after.swapping && !failed.after.dim, failed);

      // 2. A → B → A fast: B's open is already loading its history when A is clicked again. B must stop there (it is never
      //    connected or shown under A's header), and A is what ends up open.
      const rapid = await b.eval(`return (async () => {
        ${helpers}
        const list = railOpen();
        if (list.length < 2) return { count: list.length };
        const A = list[0], B = list[1];
        await ChatUI.openKey(A.key);
        await wait(450);
        HistAhead.clear();
        const origApi = api, h = gate(), at = gate();
        let holdA = false;
        api = async (url, body) => {
          if (typeof url === 'string' && url.startsWith('/api/chat/history') && B.sessionId && url.includes(encodeURIComponent(B.sessionId))) await h.p;
          if (url === '/api/chat/attach' && holdA && body && body.key === A.key) await at.p;
          return origApi(url, body);
        };
        try {
          const pB = ChatUI.openKey(B.key);
          await wait(150);
          const started = C.key === B.key;   // B's open got as far as loading its history
          holdA = true;
          const pA = ChatUI.openKey(A.key);
          await wait(30);
          h.open();
          await wait(250);
          const mid = { title: $c('cTitle').textContent, connected: !!C.es, locked: locked(), revealed: !chat.classList.contains('chat-swapping') && !$c('cFeed').classList.contains('feed-switching') };
          at.open();
          await Promise.all([pA, pB]);
          await wait(450);
          const end = { key: C.key, title: $c('cTitle').textContent, connected: !!C.es, locked: locked(), marks: marks() };
          return { count: list.length, started, aTitle: A.title, aKey: A.key, mid, end };
        } finally { api = origApi; }
      })()`);
      t.check('a newer switch stops an older one that is still loading: it is never connected or shown under the newer header',
        rapid.count >= 2 && rapid.started && rapid.mid.title === rapid.aTitle && !rapid.mid.connected && rapid.mid.locked && !rapid.mid.revealed, rapid);
      t.check('after A → B → A, A is open, connected, unlocked and marked',
        rapid.end && rapid.end.key === rapid.aKey && rapid.end.title === rapid.aTitle && rapid.end.connected && !rapid.end.locked
        && rapid.end.marks.length === 1 && rapid.end.marks[0] === rapid.aKey, rapid);

      // 3. An older open that fails late doesn't take down the ghost of the newer one.
      const late = await b.eval(`return (async () => {
        ${helpers}
        const list = railOpen();
        if (list.length < 2) return { count: list.length };
        const A = list[0], B = list[1];
        await ChatUI.openKey(A.key);
        await wait(450);
        const origApi = api, gb = gate(), ga = gate();
        let holdA = false;
        api = async (url, body) => {
          if (url === '/api/chat/attach' && body && body.key === B.key) { await gb.p; throw new Error('gone'); }
          if (url === '/api/chat/attach' && holdA && body && body.key === A.key) await ga.p;
          return origApi(url, body);
        };
        try {
          const pB = ChatUI.openKey(B.key).catch(e => e);
          await wait(40);
          holdA = true;
          const pA = ChatUI.openKey(A.key);
          await wait(40);
          const hadGhost = !!document.querySelector('.c-main > .c-ghost');
          gb.open(); const bResult = await pB;
          const mid = { ghost: !!document.querySelector('.c-main > .c-ghost'), swapping: chat.classList.contains('chat-swapping'), locked: locked() };
          ga.open(); await pA; await wait(450);
          return { count: list.length, hadGhost, bThrew: bResult instanceof Error, mid, end: { key: C.key, locked: locked(), ghost: !!document.querySelector('.c-main > .c-ghost') }, aKey: A.key };
        } finally { api = origApi; }
      })()`);
      t.check('an older open that fails after a newer one started leaves the newer one’s ghost and lock alone',
        late.count >= 2 && late.hadGhost && late.mid.ghost && late.mid.swapping && late.mid.locked
        && late.end.key === late.aKey && !late.end.locked && !late.end.ghost, late);

      // 3b. A slow open: past the ghost's moment, the last chat isn't shown again under the next one's header; the ghost
      //     becomes the loading skeleton until the next chat is in.
      const slow = await b.eval(`return (async () => {
        ${helpers}
        const list = railOpen();
        if (list.length < 2) return { count: list.length };
        const A = list[0], B = list[1];
        await ChatUI.openKey(A.key);
        await wait(450);
        const origApi = api, g = gate();
        api = async (url, body) => { if (url === '/api/chat/attach' && body && body.key === B.key) await g.p; return origApi(url, body); };
        try {
          const pB = ChatUI.openKey(B.key);
          await wait(1700);
          const ghost = document.querySelector('.c-main > .c-ghost');
          const mid = { ghost: !!ghost, skeleton: !!(ghost && ghost.querySelector('.c-skel')), copies: ghost ? ghost.querySelectorAll('.c-ghost-feed > :not(.c-skel)').length : -1,
            hidden: getComputedStyle($c('cScroll')).opacity === '0', title: $c('cTitle').textContent, locked: locked() };
          g.open(); await pB; await wait(450);
          return { count: list.length, bTitle: B.title, mid, end: { key: C.key, ghost: !!document.querySelector('.c-main > .c-ghost'), opacity: getComputedStyle($c('cScroll')).opacity }, bKey: B.key };
        } finally { api = origApi; }
      })()`);
      t.check('a slow switch shows the loading skeleton, never the last chat, under the next chat’s header until it opens',
        slow.count >= 2 && slow.mid.ghost && slow.mid.skeleton && slow.mid.copies === 0 && slow.mid.hidden && slow.mid.title === slow.bTitle && slow.mid.locked
        && slow.end.key === slow.bKey && !slow.end.ghost && slow.end.opacity === '1', slow);

      // 4. Watching a chat that runs elsewhere, from the middle of a switch, leaves no ghost, lock or direction behind.
      const watched = await b.eval(`return (async () => {
        ${helpers}
        const list = railOpen();
        if (list.length < 2) return { count: list.length };
        const A = list[0], B = list[1];
        await ChatUI.openKey(A.key);
        await wait(450);
        const origApi = api, g = gate();
        api = async (url, body) => { if (url === '/api/chat/attach' && body && body.key === B.key) await g.p; return origApi(url, body); };
        try {
          const pB = ChatUI.openKey(B.key);
          await wait(40);
          const other = S.projects.flatMap(p => p.sessions).find(s => !list.some(x => x.sessionId === s.id) && (s.provider || 'claude') === 'claude');
          const pW = ChatUI.watch({ sessionId: other.id, source: 'terminal' });
          const right = { ghost: !!document.querySelector('.c-main > .c-ghost'), swapping: chat.classList.contains('chat-swapping'), locked: locked(), dir: pendingChatDir };
          await pW;
          g.open(); await pB; await wait(200);
          const end = { watching: !!C.watch, title: $c('cTitle').textContent, otherTitle: other.title, ghost: !!document.querySelector('.c-main > .c-ghost'), scrollOpacity: getComputedStyle($c('cScroll')).opacity };
          ChatUI.close(true);
          return { count: list.length, right, end };
        } finally { api = origApi; }
      })()`);
      t.check('watching a chat from the middle of a switch clears the ghost, the lock and the switch direction',
        watched.count >= 2 && !watched.right.ghost && !watched.right.swapping && !watched.right.locked && watched.right.dir === null
        && watched.end.watching && watched.end.title === watched.end.otherTitle && !watched.end.ghost && watched.end.scrollOpacity === '1', watched);

      // 5. The ghost lines up with the chat it copies at a bigger text size, can't be reached with Tab, and the hidden
      //    chat under it takes no input meanwhile.
      const ghostFit = await b.eval(`return (async () => {
        ${helpers}
        const list = railOpen();
        if (list.length < 2) return { count: list.length };
        const A = list[0], B = list[1];
        const root = document.documentElement, oldText = root.style.getPropertyValue('--look-text');
        root.style.setProperty('--look-text', '1.25'); root.style.setProperty('--look-ui', '1.1');
        await ChatUI.openKey(A.key);
        await wait(450);
        const sc = $c('cScroll'), feed = $c('cFeed'), scr = sc.getBoundingClientRect();
        const real = [...feed.children].filter(x => !x.hidden && x.id !== 'cEarlier' && x.getBoundingClientRect().height && x.getBoundingClientRect().bottom > scr.top && x.getBoundingClientRect().top < scr.bottom).pop();
        const rr = real ? real.getBoundingClientRect() : null;
        const origApi = api, g = gate();
        api = async (url, body) => { if (url === '/api/chat/attach' && body && body.key === B.key) await g.p; return origApi(url, body); };
        try {
          const pB = ChatUI.openKey(B.key);
          await wait(40);
          const ghost = document.querySelector('.c-main > .c-ghost');
          const clones = ghost ? [...ghost.querySelectorAll('.c-ghost-feed > *')] : [];
          const gr = clones.length ? clones[clones.length - 1].getBoundingClientRect() : null;
          const mid = { ghost: !!ghost, ghostInert: !!(ghost && ghost.inert), scrollInert: sc.inert,
            dTop: rr && gr ? Math.round(gr.top - rr.top) : null, dLeft: rr && gr ? Math.round(gr.left - rr.left) : null, dWidth: rr && gr ? Math.round(gr.width - rr.width) : null };
          g.open(); await pB; await wait(450);
          return { count: list.length, mid, after: { scrollInert: sc.inert } };
        } finally { api = origApi; root.style.removeProperty('--look-ui'); if (oldText) root.style.setProperty('--look-text', oldText); else root.style.removeProperty('--look-text'); }
      })()`);
      t.check('at a bigger text size the switch ghost sits exactly over what it copies',
        ghostFit.count >= 2 && ghostFit.mid.ghost && Math.abs(ghostFit.mid.dTop) <= 2 && Math.abs(ghostFit.mid.dLeft) <= 2 && Math.abs(ghostFit.mid.dWidth) <= 2, ghostFit);
      t.check('the switch ghost is inert, and so is the hidden chat under it until the next one shows',
        ghostFit.mid.ghostInert && ghostFit.mid.scrollInert && !ghostFit.after.scrollInert, ghostFit);

      // 6. Closing a chat and opening another within the close animation: closing that one still returns focus to the page.
      const focusBack = await b.eval(`return (async () => {
        ${helpers}
        const list = railOpen();
        if (list.length < 2) return { count: list.length };
        await ChatUI.openKey(list[0].key);
        await wait(450);
        ChatUI.close();
        await wait(40);
        await ChatUI.openKey(list[1].key);
        await wait(450);
        ChatUI.close();
        await wait(450);
        const el = document.activeElement;
        return { count: list.length, onBody: el === document.body || !el, active: el ? (el.id || el.className || el.tagName) : null };
      })()`);
      t.check('a chat reopened during the close animation still returns focus to the page when it closes',
        focusBack.count >= 2 && !focusBack.onBody, focusBack);

      // 7. Closing a chat redraws the parts of the hub the in-place patch used to skip.
      const hubBack = await b.eval(`return (async () => {
        ${helpers}
        await go('hub'); await wait(300);
        const calls = [];
        const keep = { renderJump: window.renderJump, renderAideHub: window.renderAideHub, mount: typeof V6Home === 'object' ? V6Home.mount : null };
        window.renderJump = function () { calls.push('jump'); return keep.renderJump.apply(this, arguments); };
        window.renderAideHub = function () { calls.push('aide'); return keep.renderAideHub.apply(this, arguments); };
        if (keep.mount) V6Home.mount = function () { calls.push('launch'); return keep.mount.apply(this, arguments); };
        try {
          await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
          await wait(400);
          ChatUI.close();
          await wait(900);
          return { calls, v6: typeof V6 === 'object' && V6.active(), view: S.view };
        } finally {
          window.renderJump = keep.renderJump; window.renderAideHub = keep.renderAideHub;
          if (keep.mount) V6Home.mount = keep.mount;
        }
      })()`);
      t.check('closing a chat over the hub redraws the jump bar, the Companion section and (new design) the launch box',
        hubBack.view === 'hub' && hubBack.calls.includes('jump') && hubBack.calls.includes('aide') && (!hubBack.v6 || hubBack.calls.includes('launch')), hubBack);

      // 8. On a phone: the chat keeps its full-screen layout while it fades out, and the closed drawer's backdrop
      //    doesn't catch taps (and doesn't fade when motion is off).
      const p = await t.open({ width: 700, height: 900 });
      await sleep(700);
      const phone = await p.eval(`return (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
        await wait(450);
        const openTop = getComputedStyle($c('chat')).top;
        ChatUI.close();
        await wait(60);
        const fading = { closing: $c('chat').classList.contains('closing'), top: getComputedStyle($c('chat')).top, bar: getComputedStyle(document.querySelector('.bar')).display };
        await wait(450);
        const done = { hidden: $c('chat').hidden, bar: getComputedStyle(document.querySelector('.bar')).display };
        const nb = $('navBack');
        const closedPe = getComputedStyle(nb).pointerEvents;
        setNavOpen(true); await wait(250);
        const openPe = getComputedStyle(nb).pointerEvents;
        setNavOpen(false); await wait(250);
        Local.motion = false; applyMotion();
        const stillDur = getComputedStyle(nb).transitionDuration;
        Local.motion = true; applyMotion();
        const movingDur = getComputedStyle(nb).transitionDuration;
        return { openTop, fading, done, closedPe, openPe, stillDur, movingDur };
      })()`);
      t.check('on a phone the chat keeps its full-screen layout while it fades out',
        phone.fading.closing && phone.fading.top === phone.openTop && phone.fading.bar === 'none' && phone.done.hidden && phone.done.bar !== 'none', phone);
      // (Motion off: no fade, or one too short to see; the new design turns every transition down to a hundredth of a ms.)
      const instant = d => d.split(',').every(x => parseFloat(x) <= 0.001);
      t.check('on a phone the closed drawer backdrop takes no taps, and only fades when motion is on',
        phone.closedPe === 'none' && phone.openPe !== 'none' && instant(phone.stillDur) && !instant(phone.movingDur), phone);
    },
  },
  {
    name: 'nav motion switch failures',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(700);
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); go('hub'); return 1`);
      await sleep(800);
      // (As in the suite above: each open chat reattaches as itself.)
      await b.eval(`const raw = api;
        api = async (url, body) => {
          const r = await raw(url, body);
          const act = url === '/api/chat/attach' && body && r && r.key !== body.key ? findActivity(body.key) : null;
          return act ? { ...r, key: act.key, sessionId: act.sessionId, provider: act.provider || 'claude', title: act.title, folder: act.folder, cwd: act.cwd, accountId: act.accountId, accountName: act.accountName, companionKey: null, companionThread: null, crew: null, mate: null, parentKey: null } : r;
        };
        return 1`);
      const helpers = `
        const chat = $c('chat');
        const marks = () => [...document.querySelectorAll('#nav .nav-chat[aria-current="true"]')].map(x => x.dataset.navopen || x.dataset.navchat);
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const gate = () => { let open; const p = new Promise(r => { open = r; }); return { p, open }; };
        const locked = () => !!chat.querySelector('.c-dock').inert;
      `;

      // 1. From the hub, an open that fails still says why, and a chat that's gone still reaches its caller's fallback.
      const fromHub = await b.eval(`return (async () => {
        ${helpers}
        if (ChatUI.isOpen()) ChatUI.close(true);
        await wait(300);
        const list = railOpen();
        const origApi = api, origToast = toast, said = [];
        toast = (msg, ...rest) => { said.push(String(msg)); return origToast(msg, ...rest); };
        api = async (url, body) => {
          if (url === '/api/chat/open') { const e = new Error('Codex is signed out on this PC'); e.reason = 'codex-signin'; throw e; }
          if (url === '/api/chat/attach') { const e = new Error('That chat has ended'); e.status = 404; throw e; }
          return origApi(url, body);
        };
        try {
          await ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} });
          await wait(80);
          const opened = { hidden: chat.hidden, said: said.slice(), locked: locked() };
          let threw = null;
          if (list.length) { try { await ChatUI.openKey(list[0].key); } catch (e) { threw = e.message; } }
          await wait(80);
          return { opened, threw, count: list.length, hidden: chat.hidden, marks: marks() };
        } finally { api = origApi; toast = origToast; }
      })()`);
      t.check('from the hub, an open that fails still says why, and the chat closes again',
        fromHub.opened.hidden && fromHub.opened.said.some(x => /signed out/.test(x)) && !fromHub.opened.locked, fromHub);
      t.check('from the hub, a chat that has gone still reaches its caller’s fallback, and no row stays marked',
        fromHub.count >= 1 && fromHub.threw === 'That chat has ended' && fromHub.hidden && fromHub.marks.length === 0, fromHub);

      // 2. B still loading, C clicked, C fails and B can't be reached either: B is tried again once (not over and
      //    over), and then the hub shows rather than half a chat.
      const once = await b.eval(`return (async () => {
        ${helpers}
        const list = railOpen();
        if (list.length < 3) return { count: list.length };
        const A = list[0], B = list[1], Cc = list[2];
        await ChatUI.openKey(A.key);
        await wait(450);
        HistAhead.clear();
        const origApi = api, h = gate();
        let bTries = 0, down = false;
        api = async (url, body) => {
          if (typeof url === 'string' && url.startsWith('/api/chat/history') && B.sessionId && url.includes(encodeURIComponent(B.sessionId))) await h.p;
          if (url === '/api/chat/attach' && body && body.key === B.key) { bTries++; if (down) { const e = new Error('Can’t reach this PC'); throw e; } }
          if (url === '/api/chat/attach' && body && body.key === Cc.key) { await wait(60); const e = new Error('Can’t reach this PC'); throw e; }
          return origApi(url, body);
        };
        try {
          const pB = ChatUI.openKey(B.key);
          await wait(150);
          const started = C.key === B.key && !C.ready;
          down = true;
          const pC = ChatUI.openKey(Cc.key).catch(e => e);
          h.open();
          const cResult = await pC; await pB;
          await wait(900);
          return { count: list.length, started, bTries, cThrew: cResult instanceof Error, end: { hidden: chat.hidden, key: C.key, locked: locked(), ghost: !!document.querySelector('.c-main > .c-ghost'), marks: marks() } };
        } finally { api = origApi; }
      })()`);
      t.check('a chat underneath that was still opening is tried again once, then the hub shows rather than half a chat',
        once.count >= 3 && once.started && once.cThrew && once.bTries === 2 && once.end.hidden && once.end.key === null && !once.end.locked && !once.end.ghost && once.end.marks.length === 0, once);

      // 3. From the hub, a chat clicked and closed again before it opens leaves no row marked.
      const backOut = await b.eval(`return (async () => {
        ${helpers}
        if (ChatUI.isOpen()) ChatUI.close(true);
        await wait(300);
        const list = railOpen();
        if (!list.length) return { count: 0 };
        const A = list[0];
        const origApi = api, g = gate();
        api = async (url, body) => { if (url === '/api/chat/attach' && body && body.key === A.key) await g.p; return origApi(url, body); };
        try {
          const p = ChatUI.openKey(A.key);
          await wait(60);
          const mid = marks();
          ChatUI.close();
          await wait(80);
          const closed = marks();
          g.open(); await p; await wait(600);
          return { count: list.length, aKey: A.key, mid, closed, end: marks(), hidden: chat.hidden };
        } finally { api = origApi; }
      })()`);
      t.check('a chat clicked on the hub and closed before it opens leaves no row marked',
        backOut.count >= 1 && backOut.mid.length === 1 && backOut.mid[0] === backOut.aKey && backOut.closed.length === 0 && backOut.end.length === 0 && backOut.hidden, backOut);
    },
  },
];
