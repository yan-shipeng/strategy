/* v163 真浏览器冒烟：单图决策页 + 动作抽屉 + ⓘ 浮窗 + 双击全屏介绍 + 读图面板 + 执行一回合 */
const puppeteer = require('puppeteer-core');

const R = [];
const t = (name, ok, extra) => R.push((ok ? 'ok  ' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: 'new',
    args: ['--user-data-dir=C:/temp/pptr-v163', '--window-size=1400,900', '--lang=zh-CN'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('requestfailed', r => errors.push('reqfail: ' + r.url()));
  page.on('response', r => { if (r.status() === 404 && !/favicon/.test(r.url())) errors.push('404: ' + r.url()); });

  await page.goto('http://127.0.0.1:8931/game_i18n.html?v=' + Date.now() + '#nocine', { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(800);

  // 进入模拟
  const started = await page.evaluate(() => {
    try{
      state.learnerName = 'v163smoke';
      revealSimulationChrome(); showScreen('decision'); render();
      return true;
    }catch(e){ return 'ERR ' + e.message; }
  });
  t('enter decision screen', started === true, String(started));

  // 单图结构：networkSvg2 有节点，旧 networkSvg 不存在
  const graph = await page.evaluate(() => ({
    nodes: document.querySelectorAll('#networkSvg2 g.node').length,
    oldSvg: !!document.getElementById('networkSvg'),
    netScreen: !!document.getElementById('screen-network'),
    footer: !!document.getElementById('decisionFooter'),
    pickBtn: !!document.getElementById('actionSheetBtn'),
    rail: !!document.getElementById('actionRail'),
    footerH: getComputedStyle(document.documentElement).getPropertyValue('--footer-h').trim(),
  }));
  t('single graph rendered', graph.nodes === 13, JSON.stringify(graph));
  t('old network screen gone', !graph.oldSvg && !graph.netScreen);
  t('footer + rail + pick button in dom', graph.footer && graph.rail && graph.pickBtn);
  t('--footer-h measured', graph.footerH !== '' && parseInt(graph.footerH) > 30, graph.footerH);

  // 开抽屉
  await page.click('#actionSheetBtn');
  await sleep(450);
  const railOpen = await page.evaluate(() => document.getElementById('actionRail').classList.contains('open') && document.getElementById('asBackdrop').classList.contains('open'));
  t('rail opens via pick button', railOpen);

  // ⓘ 浮窗：不选中动作
  await page.evaluate(() => {
    // 展开第一组（自动展开已做），找一张卡的 ⓘ
    const card = document.querySelector('#actionList .action');
    if(!card) return;
    const dt = card.querySelector('.desc-toggle');
    if(dt) dt.click();
  });
  await sleep(300);
  const info = await page.evaluate(() => ({
    shown: !document.getElementById('actInfo').hidden,
    selNull: state.selectedAction === null,
  }));
  t('act-info popup shows without selecting', info.shown && info.selNull, JSON.stringify(info));
  await page.click('#actInfoCancel');
  await sleep(200);
  t('act-info closes', await page.evaluate(() => document.getElementById('actInfo').hidden));

  // 选动作（选一张 need>0 的）
  const picked = await page.evaluate(() => {
    const idx = ACTIONS.findIndex(a => a.id === 'persuade');
    chooseAction(idx);
    return { idx, open: document.getElementById('actionRail').classList.contains('open') };
  });
  await sleep(400);
  t('chooseAction keeps rail open', picked.open);
  const targetsVisible = await page.evaluate(() => !!document.querySelector('#actionList .target-selector.show'));
  t('target selector visible in card', targetsVisible);

  // 在地图上点一个人 → 选中目标
  await page.evaluate(() => {
    const g = document.querySelector('#networkSvg2 g.node[data-id="ops"]');
    g.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(300);
  const sel = await page.evaluate(() => state.selectedTargets.slice());
  t('map click selects target', sel.includes('ops'), JSON.stringify(sel));

  // 双击另一个人 → 全屏人物介绍
  await page.evaluate(() => {
    const g = document.querySelector('#networkSvg2 g.node[data-id="engineer"]');
    g.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    g.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    g.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(400);
  const fp = await page.evaluate(() => ({
    open: document.getElementById('fullProfile').classList.contains('open'),
    hasBody: document.getElementById('fpBody').innerHTML.length > 100,
  }));
  t('dblclick opens full profile', fp.open && fp.hasBody, JSON.stringify(fp));
  await page.click('#fpClose');
  await sleep(400);

  // ? 读图 开合（用 JS click，避开抽屉遮罩的命中测试波动）
  await page.evaluate(() => document.getElementById('mapHelpBtn').click());
  await sleep(250);
  t('map help opens', await page.evaluate(() => !document.getElementById('mapHelp').hidden));
  await page.evaluate(() => document.getElementById('mapHelpBtn').click());
  await sleep(250);

  // ↻ 重播（还没有执行过动作 → toast）
  await page.click('#networkReplayBtn');
  await sleep(200);

  // 执行一回合（nocine：无动画，直接落地）
  const exec = await page.evaluate(() => {
    try{
      state.credibility = 10;
      runTurn();
      return { round: state.round };
    }catch(e){ return 'ERR ' + e.message; }
  });
  await sleep(1900);
  const exec2 = await page.evaluate(() => ({
    round: state.round,
    modal: document.getElementById('impactModal').classList.contains('show'),
  }));
  t('turn executes, round advanced', exec2.round === 2 && exec2.modal, JSON.stringify(exec2));

  // 结果页后回决策页，重播可用
  await page.evaluate(() => { closeModal(); showScreen('decision'); render(); location.hash=''; });
  await sleep(400);
  await page.evaluate(() => document.getElementById('networkReplayBtn').click());
  await sleep(500);
  const cine = await page.evaluate(() => !!(document.getElementById('cine') || document.querySelector('.fx-netcine')));
  t('replay shows cinematic', cine);

  // 英文切换
  await page.evaluate(() => I18N.set('en'));
  await sleep(500);
  const en = await page.evaluate(() => ({
    pick: document.getElementById('actionSheetBtn').textContent,
    help: document.getElementById('mapHelpBtn').textContent,
    railLabel: document.querySelector('.as-glabel') ? document.querySelector('.as-glabel').textContent : '',
    graphRedrawn: document.querySelectorAll('#networkSvg2 g.node').length,
  }));
  t('EN: stage tools translated', /How to read/.test(en.help) && /Replay/.test(en.pick) === false, JSON.stringify(en));
  console.log('EN snapshot:', JSON.stringify(en, null, 1));

  t('no page errors', errors.length === 0, errors.slice(0, 3).join(' ;; '));

  console.log(R.join('\n'));
  const fails = R.filter(x => x.startsWith('FAIL'));
  console.log(fails.length ? 'SMOKE FAILURES: ' + fails.length : 'SMOKE ALL PASS');
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('HARNESS ERR', e); process.exit(2); });
