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
];
