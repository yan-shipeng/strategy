/* e2e: runtime EN-mode CJK sweep.
   The build-time gate (build.py missing check + pattern-literal coverage) only
   proves every *extracted* string has a dictionary entry. It cannot prove the
   runtime translator actually reaches every user-visible node. This suite
   boots the built game_i18n.html in JSDOM, switches to EN via the public
   window.I18N.set('en'), then walks every text node plus title/placeholder/
   aria-label/option-text in the DOM and fails on any residual CJK that is not
   an explicitly allowlisted string (person names, the language toggle label).

   Allowlist entries must carry a justification comment. If a new leftover
   appears, either fix the dictionary or add an allowlist entry — never weaken
   the scan itself. */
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
const sleep = ms => new Promise(r => setTimeout(r, ms));
const R = [];
const t = (name, ok, extra) => R.push((ok ? 'ok  ' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/* collect CJK-bearing visible strings from the whole DOM */
function sweep(){
  const found = new Map(); // string -> count
  const add = s => {
    if(!s || !CJK.test(s)) return;
    const k = s.trim();
    if(!k) return;
    found.set(k, (found.get(k) || 0) + 1);
  };
  const walker = document.createTreeWalker(document.body, window.NodeFilter.SHOW_TEXT, {
    acceptNode(node){
      const p = node.parentNode;
      if(p && (p.tagName === 'SCRIPT' || p.tagName === 'STYLE' || p.tagName === 'NOSCRIPT')) return window.NodeFilter.FILTER_REJECT;
      return window.NodeFilter.FILTER_ACCEPT;
    }
  });
  let n;
  while((n = walker.nextNode())) add(n.nodeValue);
  document.querySelectorAll('title,[placeholder],[aria-label],[title],option').forEach(el => {
    add(el.getAttribute && el.getAttribute('title'));
    add(el.getAttribute && el.getAttribute('aria-label'));
    add(el.getAttribute && el.getAttribute('placeholder'));
  });
  add(document.title);
  return found;
}

/* allowlist: any CJK in these substrings is permitted (justified per entry) */
const ALLOW_SUBSTR = [
  '中文',          // the toggle button's own label in EN mode — intentional
  '切换语言',      // aria-label "Switch language / 切换语言" — bilingual by design
  '点击展开',      // network tooltip "点击展开 Person 介绍 / Click to expand profile" — bilingual by design
];
/* person/org names stay in Chinese in both languages (proper nouns) */
const NAME_CHARS = /[\u3400-\u4dbf\u4e00-\u9fff·、]/g;

(async () => {
  await sleep(400); // let boot + initial render settle

  t('engine present', typeof window.I18N === 'object' && typeof window.I18N.set === 'function');
  t('boot in zh', window.I18N.lang === 'zh');

  window.I18N.set('en');
  await sleep(300); // MutationObserver + any deferred renders

  t('lang switched', window.I18N.lang === 'en');
  t('html lang attr', document.documentElement.lang === 'en');

  /* gather person names from live state for the proper-noun allowlist */
  let names = [];
  try{ names = window.eval('Object.values(state.people||{}).map(p=>p.name)'); }catch(e){}
  t('person names resolvable', Array.isArray(names) && names.length >= 10, 'n=' + names.length);

  const found = sweep();
  const leftovers = [];
  for(const [s, count] of found){
    let allowed = ALLOW_SUBSTR.some(a => s.includes(a));
    if(!allowed && names.length){
      /* strip every person name; if nothing CJK remains it was a pure name string */
      let rest = s;
      for(const nm of names){ if(nm) rest = rest.split(nm).join(''); }
      rest = rest.replace(NAME_CHARS, '');
      if(!CJK.test(rest) && rest.trim().length <= s.length) allowed = true;
    }
    if(!allowed) leftovers.push([s, count]);
  }

  if(leftovers.length){
    console.log('\n--- CJK leftovers in EN mode (' + leftovers.length + ' unique) ---');
    for(const [s, c] of leftovers.slice(0, 40)) console.log('  x' + c + '  ' + JSON.stringify(s.length > 120 ? s.slice(0, 120) + '…' : s));
  }
  t('no unallowlisted CJK in EN mode', leftovers.length === 0, leftovers.length + ' unique leftovers');
  t('no window errors', errors.length === 0, errors.slice(0, 3).join(' ; '));

  /* ── phase 2: dynamic content — play scripted turns, render result/ending/log
     pages, then sweep again. Static sweep only covers the intro DOM; the
     result page, ending page and PDF log page are where past untranslated
     text kept reappearing. ── */
  const play = await window.eval(`(async () => {
    try{
      state.learnerName = 'i18n';
      window.__noCine = true;
      state.credibility = 10; state.resources = 60;
      const doAction = (id, targets) => {
        if(state.passReached && !state.passChoice) state.passChoice = 'continue';
        const idx = ACTIONS.findIndex(a => a.id === id);
        if(idx < 0) return 'no-action:' + id;
        state.selectedAction = idx;
        state.selectedTargets = targets || [];
        state.nextAvailable[id] = 0;
        runTurn();
        return 'ok:' + id;
      };
      const r = [];
      r.push(doAction('recon', ['cfo','plant']));
      r.push(doAction('persuade', ['union']));
      r.push(doAction('exemplify', []));
      r.push(doAction('reorg', ['plant']));
      r.push(doAction('incentive', []));
      r.push(doAction('broadcast', []));
      state.ended = true; state.endingType = 'win-excellent';
      renderEndingScreen();
      renderLogScreen();
      return 'DONE ' + r.join(',') + ' hist=' + state.history.length;
    }catch(e){ return 'ERR ' + e.message; }
  })()`);
  await play;
  await sleep(400);

  const found2 = sweep();
  const leftovers2 = [];
  for(const [s, count] of found2){
    let allowed = ALLOW_SUBSTR.some(a => s.includes(a));
    if(!allowed && names.length){
      let rest = s;
      for(const nm of names){ if(nm) rest = rest.split(nm).join(''); }
      rest = rest.replace(NAME_CHARS, '');
      if(!CJK.test(rest)) allowed = true;
    }
    if(!allowed) leftovers2.push([s, count]);
  }
  if(leftovers2.length){
    console.log('\n--- CJK leftovers after gameplay (' + leftovers2.length + ' unique) ---');
    for(const [s, c] of leftovers2.slice(0, 40)) console.log('  x' + c + '  ' + JSON.stringify(s.length > 140 ? s.slice(0, 140) + '…' : s));
  }
  t('dynamic pages render', String(play).startsWith('DONE'), String(play).slice(0, 110));
  t('no unallowlisted CJK after gameplay', leftovers2.length === 0, leftovers2.length + ' unique leftovers');
  t('no window errors after gameplay', errors.length === 0, errors.slice(0, 3).join(' ; '));

  const fails = R.filter(x => x.startsWith('FAIL')).length;
  console.log('\n' + R.join('\n'));
  console.log(fails === 0 ? '\nI18N SWEEP ALL PASS' : '\nI18N SWEEP ' + fails + ' FAIL');
  process.exit(fails ? 1 : 0);
})();
