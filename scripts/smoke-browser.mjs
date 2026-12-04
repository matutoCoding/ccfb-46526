/**
 * 浏览器冒烟测试（puppeteer-core + 系统 Chrome，SwiftShader 软件 WebGL）。
 * 用法：node scripts/smoke-browser.mjs [baseUrl]
 * 产物：smoke-shots/*.png 截图、smoke-downloads/ 导出文件。
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const base = process.argv[2] ?? 'http://127.0.0.1:4173/';
const shotDir = path.join(root, 'smoke-shots');
const dlDir = path.join(root, 'smoke-downloads');
fs.mkdirSync(shotDir, { recursive: true });
fs.mkdirSync(dlDir, { recursive: true });
for (const f of fs.readdirSync(dlDir)) fs.rmSync(path.join(dlDir, f));

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const errors = [];
const consoleErrors = [];
const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) errors.push(`${name}: ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForFile(pattern, timeoutMs = 40000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const hit = fs.readdirSync(dlDir).find((f) => pattern.test(f));
    if (hit) return path.join(dlDir, hit);
    await sleep(400);
  }
  return null;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
  ],
});

try {
  const page = await browser.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300));
  });
  page.on('pageerror', (err) => {
    consoleErrors.push('PAGEERROR: ' + (err.stack || err.message).slice(0, 500));
  });

  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true }).catch(() => {});

  // ── 工单页（IndexedDB 播种） ──
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.order-card', { timeout: 20000 });
  await sleep(1200);
  const cardCount = await page.$$eval('.order-card', (els) => els.length);
  record('工单页渲染 10 张测试铭牌卡片', cardCount === 10, `cards=${cardCount}`);
  await page.screenshot({ path: path.join(shotDir, '01-orders.png'), fullPage: false });

  // 持久化：刷新后仍在
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.order-card', { timeout: 20000 });
  await sleep(800);
  const cardCount2 = await page.$$eval('.order-card', (els) => els.length);
  record('IndexedDB 持久化（刷新后仍 10 张）', cardCount2 === 10, `cards=${cardCount2}`);

  // ── 版面设计页 ──
  await page.goto(base + '#/design/wo-001', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.editor-canvas', { timeout: 15000 });
  await sleep(1500);
  const canvasSize = await page.$eval('.editor-canvas', (c) => ({ w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight }));
  record('设计页编辑器画布已初始化', canvasSize.w > 100 && canvasSize.cw > 400, JSON.stringify(canvasSize));
  const riskRows = await page.$$eval('.risk-row', (els) => els.length);
  record('设计页细线预警列表已生成', riskRows >= 5, `riskRows=${riskRows}`);
  await page.screenshot({ path: path.join(shotDir, '02-design.png') });

  // 交互：添加一个文字对象，检查属性面板后撤销（保持种子数据干净）
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll('.tool-btn')];
    btns.find((b) => b.title === '添加文字')?.click();
  });
  await sleep(400);
  const inspectorHead = await page.$eval('.inspector-head h3', (el) => el.textContent?.trim() ?? '');
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll('.tool-btn')];
    btns.find((b) => b.title === '撤销 Ctrl+Z')?.click();
  });
  await sleep(500);
  const inspectorAfterUndo = await page.$eval('.inspector-head h3', (el) => el.textContent?.trim() ?? '');
  record('设计页添加文字→属性面板→撤销', inspectorHead.includes('文字') && inspectorAfterUndo.includes('版面检查'), `head=${inspectorHead} / undo=${inspectorAfterUndo}`);

  // ── 工艺参数页 ──
  await page.goto(base + '#/process/wo-001', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.comp-table tbody tr', { timeout: 15000 });
  await sleep(800);
  const featRows = await page.$$eval('.comp-table tbody tr', (els) => els.length);
  const bannerNum = await page.$eval('.comp-banner-num', (el) => el.textContent?.trim() ?? '');
  record('工艺页补偿核算表行数 ≥ 10', featRows >= 10, `rows=${featRows}`);
  record('工艺页最大误差显示为 ~0 (≤0.02)', Number(bannerNum) < 0.02, `banner=${bannerNum}`);
  // 拖动「蚀刻深度目标」滑块到 0.30（应出现不可补偿拦截/红线）
  const setSliderByLabel = async (labelPart, value) => {
    await page.evaluate(
      ({ labelPart, value }) => {
        const field = [...document.querySelectorAll('.process-page .field')].find((f) =>
          f.querySelector('.field-label')?.textContent?.includes(labelPart),
        );
        const input = field?.querySelector('input.slider');
        if (!input) throw new Error('slider not found: ' + labelPart);
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, String(value));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
      { labelPart, value },
    );
  };
  await setSliderByLabel('蚀刻深度目标', 0.3);
  await sleep(700);
  const badBanner = await page.$eval('.comp-banner', (el) => el.classList.contains('comp-banner-bad'));
  const infeasibleRows = await page.$$eval('.row-risk-infeasible', (els) => els.length);
  record('深度拉到 0.30mm 时红线/拦截逻辑生效', badBanner && infeasibleRows > 0, `badBanner=${badBanner} infeasible=${infeasibleRows}`);
  // 恢复深度 0.10（时间联动会自动重算）
  await setSliderByLabel('蚀刻深度目标', 0.1);
  await sleep(600);
  const restoredNum = await page.$eval('.comp-banner-num', (el) => el.textContent?.trim() ?? '');
  record('深度恢复 0.10 后补偿合格', Number(restoredNum) < 0.02, `banner=${restoredNum}`);
  await page.screenshot({ path: path.join(shotDir, '03-process.png'), fullPage: true });

  // 审计弹窗
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll('button')];
    btns.find((b) => b.textContent?.includes('全量精度校验'))?.click();
  });
  await page.waitForSelector('.modal-dialog .audit-verdict', { timeout: 8000 });
  await sleep(500);
  const verdict = await page.$eval('.audit-verdict', (el) => el.textContent?.trim() ?? '');
  record('全量精度审计弹窗显示通过', verdict.includes('全部可行工况满足 0.02mm'), verdict.slice(0, 60));
  await page.screenshot({ path: path.join(shotDir, '03b-audit.png') });
  await page.evaluate(() => document.querySelector('.modal-overlay .btn-ghost')?.click());
  await sleep(300);

  // ── 蚀刻预览页（WebGL2） ──
  await page.goto(base + '#/preview/wo-006', { waitUntil: 'domcontentloaded' }); // 阳刻刻度盘，视觉对比强
  await page.waitForSelector('.gl-canvas', { timeout: 15000 });
  await sleep(3500);
  const glInfo = await page.$eval('.gl-canvas', (c) => {
    const gl = c.getContext('webgl2');
    if (!gl) return { ok: false, reason: 'no webgl2 context' };
    const px = new Uint8Array(4);
    gl.readPixels((c.width / 2) | 0, (c.height / 2) | 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { ok: true, w: c.width, h: c.height, center: Array.from(px), fallback: !!c.classList.contains('gl-fallback') };
  });
  record('预览页 WebGL2 上下文可用且渲染了像素', glInfo.ok && glInfo.center[3] === 255, JSON.stringify(glInfo));
  const fallbackShown = await page.$('.gl-fallback');
  record('未降级到 2D 预览', !fallbackShown);
  await page.screenshot({ path: path.join(shotDir, '04-preview-raised.png') });

  // 切到 wo-001 凹刻 + 换漆色 + 未补偿对比
  await page.goto(base + '#/preview/wo-001', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.gl-canvas', { timeout: 15000 });
  await sleep(3000);
  await page.evaluate(() => {
    const sw = [...document.querySelectorAll('.swatch')].find((b) => b.title === '大红漆');
    sw?.click();
    const segBtns = [...document.querySelectorAll('.mode-seg .seg-btn')];
    segBtns.find((b) => b.textContent?.includes('未补偿'))?.click();
  });
  await sleep(1200);
  await page.screenshot({ path: path.join(shotDir, '04b-preview-recess-raw-red.png') });
  await page.evaluate(() => {
    const segBtns = [...document.querySelectorAll('.mode-seg .seg-btn')];
    segBtns.find((b) => b.textContent?.includes('补偿后'))?.click();
  });
  await sleep(1000);
  await page.screenshot({ path: path.join(shotDir, '04c-preview-recess-comp.png') });

  // ── 出片页 + 真实下载 ──
  await page.goto(base + '#/film/wo-001', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.film-canvas', { timeout: 15000 });
  await sleep(1200);
  await page.screenshot({ path: path.join(shotDir, '05-film.png'), fullPage: true });

  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('导出 SVG'))?.click();
  });
  const svgFile = await waitForFile(/MP-2026-0001-film\.svg$/);
  if (svgFile) {
    const svg = fs.readFileSync(svgFile, 'utf8');
    record('SVG 导出下载成功且含补偿滤镜/元数据', svg.includes('<svg') && svg.includes('feMorphology') && svg.includes('MP-2026-0001'), `${(svg.length / 1024).toFixed(1)}KB`);
  } else record('SVG 导出下载成功', false, '文件未出现');

  // 切 300dpi PNG 并导出
  await page.evaluate(() => {
    [...document.querySelectorAll('.seg-btn')].find((b) => b.textContent?.includes('300dpi'))?.click();
    [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('导出 PNG'))?.click();
  });
  const pngFile = await waitForFile(/MP-2026-0001-film-300dpi\.png$/, 60000);
  if (pngFile) {
    const stat = fs.statSync(pngFile);
    const buf = fs.readFileSync(pngFile);
    const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    record('PNG 导出下载成功且为合法 PNG', isPng && stat.size > 20000, `${(stat.size / 1024).toFixed(0)}KB`);
  } else record('PNG 导出下载成功', false, '文件未出现');

  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('补偿报告 CSV'))?.click();
  });
  const csvFile = await waitForFile(/compensation-report\.csv$/);
  record('CSV 补偿报告导出', !!csvFile, csvFile ? `${fs.statSync(csvFile).size}B` : '缺失');

  // ── 统计页 ──
  await page.goto(base + '#/stats', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.stats-grid .chart-svg', { timeout: 15000 });
  await sleep(800);
  const statRows = await page.$$eval('.data-table tbody tr', (els) => els.length);
  record('统计页图表与明细表渲染', statRows >= 10, `tableRows=${statRows}`);
  await page.screenshot({ path: path.join(shotDir, '06-stats.png'), fullPage: true });

  // 控制台错误汇总（忽略 favicon 等无关）
  const realErrors = consoleErrors.filter((e) => !/favicon|Failed to load resource.*404/.test(e));
  record('浏览器控制台无未捕获错误', realErrors.length === 0, realErrors.slice(0, 5).join(' || ').slice(0, 600));
} catch (e) {
  record('冒烟脚本执行异常', false, String(e && e.stack ? e.stack.slice(0, 600) : e));
} finally {
  await browser.close();
}

console.log('\n──── 冒烟结果 ────');
const failed = results.filter((r) => !r.ok);
console.log(`通过 ${results.length - failed.length}/${results.length}`);
if (failed.length) {
  console.log('失败项：');
  for (const f of failed) console.log('  - ' + f.name + ' :: ' + f.detail);
  process.exit(1);
}
console.log('全部通过；截图见 smoke-shots/，导出见 smoke-downloads/');
