/* e2e: lock the behavior of the sticky/alignment machinery (desktopAlignTop,
   focusSelectedCard, fixAlignResidual, placeGroupHeader, fitDecisionSticky).
   These five mechanisms interact through timers and compensation state and were
   the highest-defect area of the codebase (v139-v148). This suite pins their
   observable contracts so future refactors can be validated.

   JSDOM does no layout, so we emulate one: element rect tops are docTop - scrollY,
   scrollTo/scrollBy move window._sy, and scrollHeight is stubbed large enough
   that clamping never kicks in (except where a test opts out). */
const fs = require('fs');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync('game_i18n.html', 'utf8');
const errors = [];
const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window){
    window.matchMedia = q => ({ matches: q.indexOf('min-width:1100px') >= 0, media: q, addListener(){}, removeListener(){} });
    window.requestAnimationFrame = cb => setTimeout(() => cb(window.performance.now()), 16);
    window.cancelAnimationFrame = id => clearTimeout(id);
    window.HTMLCanvasElement.prototype.getContext = function(){
      const grad = { addColorStop(){} };
      return new Proxy({}, { get(t, k){
        if(k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return () => grad;
        if(k === 'createImageData') return (w,h) => ({ data:new Uint8ClampedArray(w*h*4) });
        if(k === 'getImageData') return (x,y,w,h) => ({ data:new Uint8ClampedArray(w*h*4) });
        if(k === 'measureText') return () => ({ width:10 });
        if(typeof k === 'string' && !(k in t)) return t[k] = () => {};
        return t[k];
      }, set(t,k,v){ t[k]=v; return true; } });
    };
    window.IntersectionObserver = class { constructor(){} observe(){} unobserve(){} disconnect(){} };
    window.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
  }
});
const { window } = dom;
const { document } = window;

const R = [];
const t = (name, ok, extra) => R.push((ok ? 'ok  ' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---- layout emulator ---- */
window._sy = 0;
Object.defineProperty(window, 'scrollY', { get(){ return window._sy; }, configurable:true });
let scrollLog = [];
window.scrollTo = (x, y) => { scrollLog.push(['to', y]); window._sy = y; };
window.scrollBy = (x, y) => { scrollLog.push(['by', y]); window._sy += y; };
Object.defineProperty(window, 'innerWidth',  { value: 1440, configurable:true });
Object.defineProperty(window, 'innerHeight', { value: 900,  configurable:true });
Object.defineProperty(document.documentElement, 'scrollHeight', { value: 20000, configurable:true });
Object.defineProperty(document.body, 'scrollHeight', { value: 20000, configurable:true });

const sy = () => window._sy;
function setGeom(el, docTop, h){
  el.getBoundingClientRect = () => {
    const top = docTop - sy();
    return { top, bottom: top + h, height: h, left: 0, right: 300, width: 300, x: 0, y: top };
  };
}

/* ---- shared DOM handles (filled after entering the sim) ---- */
let panel, mapEl, cardEl;
const PANEL_SEL = '#screen-decision > div[data-decision-grid] > .panel:nth-child(2)';

function pinGeometry(cardDocTop, cardH, mapOffsetTop, panelH){
  setGeom(cardEl, cardDocTop, cardH);
  /* sticky map: its viewport position is the alignment line itself, independent of scroll —
     exactly what desktopAlignTop() computes (12 + boost + map.offsetTop) */
  mapEl.getBoundingClientRect = () => {
    const top = window.eval('desktopAlignTop()') ?? (12 + mapOffsetTop);
    return { top, bottom: top + 300, height: 300, left: 0, right: 300, width: 300, x: 0, y: top };
  };
  Object.defineProperty(mapEl, 'offsetTop',   { value: mapOffsetTop, configurable:true });
  Object.defineProperty(panel, 'offsetHeight', { value: panelH,        configurable:true });
}

(async () => {
  await sleep(800);
  // enter the sim straight into the decision screen
  const started = window.eval(`
    (() => {
      try{
        state.learnerName = 'aligne2e';
        if(typeof revealSimulationChrome === 'function') revealSimulationChrome();
        if(typeof showScreen === 'function') showScreen('decision');
        if(typeof render === 'function') render();
        return true;
      }catch(e){ return 'ERR ' + e.message; }
    })()
  `);
  t('enter sim (decision screen)', started === true, String(started));

  panel  = document.querySelector(PANEL_SEL);
  mapEl  = panel.querySelector('.svg-wrapper');
  cardEl = document.querySelector('#actionList .action');
  t('fixtures exist', !!(panel && mapEl && cardEl));
  cardEl.classList.add('selected');

  /* ── 1. desktopAlignTop formula ─────────────────────────── */
  window.eval('setPanelTopBoost(0)');
  pinGeometry(500, 600, 44, 400);
  const alignTop = window.eval('desktopAlignTop()');
  t('desktopAlignTop = 12 + boost + map.offsetTop', alignTop === 12 + 0 + 44, 'got ' + alignTop);

  /* ── 2. fitDecisionSticky: sticky vs no-stick ───────────── */
  window.eval('fitDecisionSticky()');
  t('panel sticks when shorter than viewport', !panel.classList.contains('no-stick'));
  const sizerH = (document.getElementById('gridSizer')||{style:{}}).style.height;
  t('grid sizer gets height when sticky', parseInt(sizerH) > 0, 'h=' + sizerH);
  pinGeometry(500, 600, 44, 950);   // panel taller than 900-14
  window.eval('fitDecisionSticky()');
  t('no-stick when panel taller than viewport', panel.classList.contains('no-stick'));
  pinGeometry(500, 600, 44, 400);
  window.eval('fitDecisionSticky()');
  t('sticky restored after panel shrinks', !panel.classList.contains('no-stick'));

  /* ── 3. focusSelectedCard: scrolls card to alignment line ─ */
  scrollLog = [];
  window._sy = 0;
  pinGeometry(500, 600, 44, 400);
  window.eval('focusSelectedCard()');
  await sleep(1300);                 // rAF + 2 retry passes + residual pass all fired
  /* focusSelectedCard parks the card at max(96, mapLine); fixAlignResidual then
     closes the remaining gap so the card top == the map top (the v147 contract) */
  const mapLine = 12 + 44;
  t('after settle, card top == map top (v147 contract)',
    Math.abs(cardEl.getBoundingClientRect().top - mapLine) <= 3 &&
    Math.abs(sy() - (500 - mapLine)) <= 2,
    'card=' + Math.round(cardEl.getBoundingClientRect().top) + ' map=' + mapLine + ' scrollY=' + sy());
  const scrollCalls = scrollLog.length;
  t('no runaway retries once settled', scrollCalls <= 4, scrollCalls + ' scroll calls');

  /* ── 4. user-scroll guard ───────────────────────────────── */
  window.eval('setPanelTopBoost(0)');
  window._sy = 0;
  scrollLog = [];
  pinGeometry(900, 600, 44, 400);
  window.eval('focusSelectedCard()');
  await sleep(120);                  // first pass scrolled to ~804 (900-96)
  window._sy = 0;                    // user grabs the page and scrolls back to top
  await sleep(800);                  // t≈920ms: both retries (280/580) have fired, residual (1000) not yet
  t('focusSelectedCard retries yield to user scroll', sy() === 0, 'scrollY=' + sy());
  /* v153：+1000ms 的残余校正同样遵守"用户滑走了就别抢"（此前没有守护，会把页面拽回去） */
  await sleep(500);                  // t≈1420ms: residual pass has fired
  t('residual pass yields to user scroll (v153)',
    sy() === 0, 'scrollY=' + sy());

  /* ── 5. fixAlignResidual: corrects a residual offset ────── */
  window.eval('setPanelTopBoost(0); _lps.v=null');   // 清掉上一场景留下的落点
  window._sy = 0;
  scrollLog = [];
  pinGeometry(140, 600, 44, 400);    // card 84px below the map's line (140 vs 56)
  window.eval('fixAlignResidual()');
  await sleep(200);                  // outer pass + nested verification pass
  t('residual correction scrolls by the delta', Math.abs(sy() - 84) <= 2, 'scrollY=' + sy());

  /* ── 6. fixAlignResidual: clamps into panel boost ───────── */
  window.eval('setPanelTopBoost(0); _lps.v=null');
  window._sy = 0;
  let frozen = true;                 // page bottomed out: scrolling does nothing
  const realScrollBy = window.scrollBy;
  window.scrollBy = (x, y) => { if(!frozen) realScrollBy(x, y); };
  pinGeometry(240, 600, 44, 400);    // d = 240-56 = 184, scroll clamped away
  window.eval('fixAlignResidual()');
  await sleep(200);
  const boost = window.eval('(function(){ return desktopAlignTop() - 12 - 44; })()');
  t('clamped correction becomes panel boost', Math.abs(boost - 184) <= 2, 'boost=' + boost);
  frozen = false;
  window.scrollBy = realScrollBy;

  /* ── 7. fixAlignResidual: undoes when the panel did not stick */
  window.eval('setPanelTopBoost(0); _lps.v=null');
  window._sy = 0;
  scrollLog = [];
  pinGeometry(140, 600, 44, 400);    // d = 84
  {
    // emulate "panel not sticking": every scroll also carries the map down by the same amount
    const baseRect = mapEl.getBoundingClientRect.bind(mapEl);
    let carried = 0;
    mapEl.getBoundingClientRect = () => {
      const r = baseRect();
      r.top += carried; r.bottom += carried; r.y += carried;
      return r;
    };
    const realBy = window.scrollBy;
    window.scrollBy = (x, y) => { carried += y; realBy(x, y); };
    window.eval('fixAlignResidual()');
    await sleep(200);
    window.scrollBy = realBy;
    mapEl.getBoundingClientRect = baseRect;
  }
  t('correction undone when map follows the scroll (no stick)', Math.abs(sy()) <= 2, 'scrollY=' + sy());

  /* ── 8. placeGroupHeader: opened group header lands on the line
     (contract: no action card selected — with a card selected the +1000ms
     residual pass legitimately re-aligns the card instead, locked below) */
  window.eval('setPanelTopBoost(0)');
  window._sy = 0;
  cardEl.classList.remove('selected');
  const gkey = window.eval('ACTION_GROUPS[0].key');
  const headerEl = document.querySelector(`#actionList .action-group-header[data-gkey="${gkey}"]`);
  setGeom(headerEl, 1200, 40);
  scrollLog = [];
  window.eval(`placeGroupHeader('${gkey}', desktopAlignTop() ?? 96)`);
  await sleep(1400);                 // rAF + 280 + 600 + fixAlignResidual(1000)
  const hTop = headerEl.getBoundingClientRect().top;
  const wantLine = 12 + 44;
  t('group header lands on map-top line when opened', Math.abs(hTop - wantLine) <= 4,
    'top=' + Math.round(hTop) + ' want=' + wantLine);

  /* ── 8b. with a card selected, the group header placement still sticks (v153):
     placeGroupHeader's own residual pass aligns the header, not the card */
  window.eval('setPanelTopBoost(0)');
  window._sy = 0;
  cardEl.classList.add('selected');
  pinGeometry(500, 600, 44, 400);
  setGeom(headerEl, 1200, 40);
  window.eval(`placeGroupHeader('${gkey}', desktopAlignTop() ?? 96)`);
  await sleep(1400);
  const hTop8b = headerEl.getBoundingClientRect().top;
  t('header placement survives a selected card (v153)',
    Math.abs(hTop8b - wantLine) <= 4,
    'header=' + Math.round(hTop8b) + ' want=' + wantLine);
  cardEl.classList.remove('selected');

  /* ── 9. mobile: whole machinery steps aside ─────────────── */
  window.matchMedia = q => ({ matches: false, media: q, addListener(){}, removeListener(){} });
  t('desktopAlignTop null on mobile', window.eval('desktopAlignTop()') === null);
  let mobileErr = null;
  try { window.eval('focusSelectedCard(); fixAlignResidual(); placeGroupHeader(ACTION_GROUPS[0].key, 96);'); }
  catch(e){ mobileErr = e.message; }
  await sleep(1200);
  t('no crash when machinery runs on mobile', mobileErr === null && errors.length === 0,
    mobileErr || errors.slice(0,2).join(' ;; '));

  t('no runtime errors across suite', errors.length === 0, errors.slice(0,3).join(' ;; '));

  console.log(R.join('\n'));
  console.log(R.filter(x => x.startsWith('FAIL')).length ? 'FAILS!' : 'ALL PASS');
  process.exit(0);
})();
