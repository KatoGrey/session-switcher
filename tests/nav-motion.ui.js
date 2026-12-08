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
];
