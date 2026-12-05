// Run with Node and Edge/Chromium. Set BROWSER_BIN to override the executable.
// Block network scripts. Pass --fallback to also omit the local chart bundle.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

async function exercise(fallback) {
  const q = selector => document.querySelector(selector);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const check = (ok, reason) => { if (!ok) throw Error(reason); };
  const click = selector => q(selector).click();
  function enter(id, value) {
    const input = q('#' + id);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function visit(id, interactive) {
    const toggle = q('.navbar-toggler');
    if (toggle.offsetWidth && !q('#dashboard-collapse.show')) {
      toggle.click();
      await wait(420);
    }
    const tab = q('#tab-' + id);
    check(tab.getClientRects().length, 'Unreachable tab ' + id);
    tab.click();
    await wait(420);
    const page = q('.dashboard-page.active');
    check(page.id === id, 'Wrong page ' + id);
    click('#quarto-skip-link');
    check(document.activeElement === page, 'Skip focus ' + id);
    check(Boolean(page.querySelector('#scope')) === interactive, 'Filter scope ' + id);
    const root = document.documentElement;
    check(root.scrollWidth <= root.clientWidth + 1, 'Horizontal overflow ' + id);
  }
  try {
    await wait(450);
    await visit('resumo-executivo', false);
    check(!window.DASH_DATA, 'Microdata loaded on the opening page');
    check(!window.Plotly, 'Chart bundle loaded before opening an interactive page');
    const zoom = q('.figure-zoom');
    zoom.focus();
    zoom.click();
    check(q('dialog[open]'), 'Figure dialog');
    click('dialog button');
    check(document.activeElement === zoom, 'Return focus after zoom');
    await visit('explorar-dados', true);
    check(window.DASH_DATA?.n === 228325, 'Microdata did not load on demand');
    if (fallback) {
      check(!window.Plotly && q('#histExpo-values[open] tbody tr'), 'Missing histogram fallback');
    } else {
      check(window.Plotly?.version === '4.1.1', 'Local Plotly bundle did not load');
      for (const id of ['histExpo','histEdu','histAge','histInc','scatEdu','scatInc','scatInf']) {
        check(q('#' + id + ' svg.main-svg') && q('#' + id).data?.length, 'Chart missing: ' + id);
      }
    }
    q('#scope').open = true;
    for (const chip of document.querySelectorAll('.chip')) {
      const rect = chip.getBoundingClientRect();
      check(rect.height >= 44 && rect.right <= document.documentElement.clientWidth, 'Clipped filter');
    }
    click('#fRegions button');
    click('#fForms button');
    await wait(300);
    check(q('#sub-scatInf').textContent.includes('fixa'), 'Single status in exposure bands');
    await visit('panorama-regional', true);
    check(q('#sub-bubble').textContent.includes('fixa'), 'Informal-only trend');
    check(q('#bubble-values tbody tr'), 'Offline regional table');
    if (!fallback) {
      check(q('#bubble svg.main-svg') && q('#bubble .scatterlayer .point'), 'Regional bubbles missing');
      check(!q('#bubble').data.some(t => t.mode === 'lines'), 'Constant rate has a trend line');
    }
    click('#panorama-regional .compare-both');
    await wait(300);
    check(q('#fRegions button').getAttribute('aria-pressed') === 'false', 'Lost region');
    check(q('#sub-bubble').textContent.includes('Diferença estimada'), 'Missing restored slope');
    if (!fallback) check(q('#bubble').data.some(t => t.mode === 'lines'), 'Trend was not redrawn');
    click('#fForms button:last-child');
    await wait(300);
    check(q('#sub-bubble').textContent.includes('fixa'), 'Formal-only trend');
    click('#fForms button');
    await wait(300);
    check(q('#scopeNote').textContent.includes('selecione'), 'Empty filter recovery');
    click('#fClear');
    await wait(300);
    await visit('microdados', true);
    enter('tExpoMin', '8');
    enter('tExpoMax', '2');
    await wait(300);
    check(q('#btnCsv').disabled && q('#tExpoMin').getAttribute('aria-invalid') === 'true', 'Range validation');
    click('#clearSearch');
    enter('tq', 'zzzinexistente');
    await wait(300);
    check(q('#btnCsv').disabled && q('#searchFeedback').textContent.includes('Nenhum'), 'Empty search');
    enter('tq', 'vendedor SP');
    await wait(300);
    let csv;
    const createURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => { csv = blob; return createURL(blob); };
    document.addEventListener('click', e => { if (e.target.download) e.preventDefault(); }, true);
    click('#btnCsv');
    const rows = (await csv.text()).trim().split(/\r?\n/).slice(1);
    check(rows.length === 1904 && rows.every(row => row.startsWith('SP,')), 'CSV content');
    const sort = q('#dataTable th button');
    sort.focus();
    sort.click();
    check(document.activeElement.matches('th[aria-sort=ascending] button'), 'Sort focus');
    click('#fClear');
    await wait(300);
    check(q('#tq').value === 'vendedor SP', 'Shared reset erased local search');
    click('#clearSearch');
    await wait(300);
    check(document.activeElement === q('#tq') && !q('#btnCsv').disabled, 'Local reset');
    await visit('nota-técnica-econometria', false);
    await visit('resumo-executivo', false);
    parent.postMessage('dashboard-test:pass', '*');
  } catch (error) {
    parent.postMessage('dashboard-test:' + error.message, '*');
  }
}

const browser = process.env.BROWSER_BIN || (process.platform === 'win32'
  ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : 'chromium');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnad-ui-'));
const fallback = process.argv.includes('--fallback');
const args = process.argv.slice(2).filter(a => a !== '--fallback');
const widths = args.length ? args.map(Number) : [320, 390, 768, 1024, 1366];
try {
  fs.cpSync(path.join(__dirname, '../docs/data'), path.join(dir, 'data'), {recursive: true});
  if (!fallback) fs.cpSync(path.join(__dirname, '../docs/vendor'), path.join(dir, 'vendor'), {recursive: true});
  const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8')
    .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="script-src file: data: \'unsafe-inline\' \'unsafe-eval\'; connect-src \'none\'">')
    .replace('</body>', () => '<script>(' + exercise + ')(' + fallback + ')</script></body>');
  fs.writeFileSync(path.join(dir, 'page.html'), html);
  for (const width of widths) {
    assert(Number.isInteger(width) && width > 0);
    const frame = path.join(dir, 'frame.html');
    fs.writeFileSync(frame, '<style>*{margin:0;border:0}</style><script>onmessage=e=>{' +
      'if(e.source===frames[0] && String(e.data).startsWith("dashboard-test:"))document.body.textContent=e.data' +
      '}</script><iframe width="' + width + '" height="844" src="page.html"></iframe>');
    const run = spawnSync(browser, ['--headless', '--disable-gpu', '--no-first-run',
      '--user-data-dir=' + path.join(dir, 'profile'), '--window-size=' + Math.max(550, width) + ',900',
      '--virtual-time-budget=20000', '--dump-dom', pathToFileURL(frame).href],
      { encoding: 'utf8', timeout: 45000, windowsHide: true });
    if (run.error) throw run.error;
    assert.equal(run.status, 0, run.stderr.slice(-400));
    assert(run.stdout.includes('<body>dashboard-test:pass</body>'), width + 'px ' + run.stdout.slice(-350));
    console.log('PASS ' + width + 'px');
  }
} finally {
  // Only the unique temporary directory created above, including the isolated browser profile.
  assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(os.tmpdir()));
  assert(path.basename(dir).startsWith('pnad-ui-'));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
}
