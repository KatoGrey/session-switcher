// The new design ("v6", ui/v6.js and ui/v6.css), stage by stage. Stage 1: the switch, the themes it reaches, the
// new finish on the shared controls, styled tooltips, and nothing moving when Animations is off.
const { sleep } = require('./browser');

const bg = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? getComputedStyle(e).backgroundImage : null; })()`;

module.exports = [
  {
    name: 'new design',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(600);
      t.check('off until it’s switched on', await b.eval(`return !document.documentElement.classList.contains('v6') && !V6.on()`));

      // The switch, in Setup → Appearance, beside "Try the new layout".
      await b.eval(`openSetup('look'); return 1`); await sleep(700);
      const flipped = await b.eval(`const c = document.querySelector('#setupBody input[data-design-v6]'); if (!c) return 'no switch'; c.click(); return c.checked`);
      t.check('Appearance has “Try the new design”', flipped === true, flipped);
      t.check('switching it on applies it at once', await b.eval(`return document.documentElement.classList.contains('v6')`));
      await b.eval(`document.getElementById('setup').open && document.getElementById('setup').close(); return 1`); await sleep(300);

      // Only the eight main themes.
      const reach = await b.eval(`const out = {};
        for (const id of ['studio-light', 'studio-dark', 'paper', 'midnight', 'sage', 'gold', 'garnet', 'crema', 'imperial', 'rebel', 'malibu', 'isekai', 'crimson']) {
          Look.set({ theme: id }); out[id] = document.documentElement.classList.contains('v6');
        }
        Look.set({ theme: 'sage', mode: 'dark' }); return out`);
      const main = ['studio-light', 'studio-dark', 'paper', 'midnight', 'sage', 'gold', 'garnet', 'crema'];
      t.check('it reaches all eight main themes', main.every(k => reach[k]), reach);
      t.check('Imperial, Rebel and the other theme families never get it', !reach.imperial && !reach.rebel && !reach.malibu && !reach.isekai, reach);
      t.check('nor the older themes under More themes', !reach.crimson, reach);
      t.check('back on a main theme, it’s back', await b.eval(`return document.documentElement.classList.contains('v6')`));

      // The new finish on the shared controls.
      await b.eval(`const h = document.createElement('div'); h.id = 'v6probe'; h.innerHTML = '<button class="btn" title="Probe tip">Plain</button><button class="btn prime">Prime</button><button class="btn quiet">Quiet</button>'; h.style.cssText = 'position:fixed;left:40%;top:45%;z-index:99999;display:flex;gap:8px'; document.body.appendChild(h); return 1`);
      await sleep(200);
      t.check('buttons get their material (a lit gradient)', /linear-gradient/.test(await b.eval(`return ${bg('#v6probe .btn')}`)));
      t.check('quiet buttons stay flat', !/gradient/.test(await b.eval(`return ${bg('#v6probe .btn.quiet')}`)));
      const prime = await b.eval(`const s = getComputedStyle(document.querySelector('#v6probe .btn.prime')); return { bg: s.backgroundImage, color: s.color }`);
      t.check('the main button is ink on its own light', /linear-gradient/.test(prime.bg), prime);

      // A styled tooltip, and the title back as soon as the pointer leaves.
      const at = await b.eval(`const r = document.querySelector('#v6probe .btn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      await sleep(700);
      const tip = await b.eval(`const t = document.querySelector('.v6-tip'); return t ? { on: t.classList.contains('on'), text: t.textContent, titleWhileUp: document.querySelector('#v6probe .btn').getAttribute('title') } : null`);
      t.check('hovering a button with a title shows a styled tooltip', tip && tip.on && tip.text === 'Probe tip', tip);
      t.check('and the browser’s own tooltip stays out of the way', tip && tip.titleWhileUp === null, tip);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 880 });
      await sleep(300);
      const after = await b.eval(`const t = document.querySelector('.v6-tip.on'); return { title: document.querySelector('#v6probe .btn').getAttribute('title'), showing: t ? t.textContent : null }`);
      t.check('the title comes back when the pointer leaves, and its tooltip goes', after.title === 'Probe tip' && after.showing !== 'Probe tip', after);

      // Remembered on this device.
      await b.eval(`location.reload(); return 1`).catch(() => {}); await sleep(3000);
      for (let i = 0; i < 30; i++) { try { if (await b.eval(`return document.readyState === 'complete' && typeof V6 === 'object'`)) break; } catch { /* loading */ } await sleep(300); }
      t.check('it stays on after a reload', await b.eval(`return V6.on() && document.documentElement.classList.contains('v6')`));

      // With Animations off, nothing moves.
      await b.eval(`document.body.classList.remove('motion'); const h = document.createElement('button'); h.className = 'btn'; h.id = 'v6still'; document.body.appendChild(h); return 1`);
      const dur = await b.eval(`return getComputedStyle(document.getElementById('v6still')).transitionDuration`);
      t.check('with Animations off, controls don’t animate', dur.split(',').every(x => parseFloat(x) <= 0.001), dur);

      // And off again: everything as it was.
      await b.eval(`V6.set(false); return 1`); await sleep(200);
      t.check('switched off, it’s gone', await b.eval(`return !document.documentElement.classList.contains('v6')`));
    },
  },
];
