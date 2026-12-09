/**
 * 打开两个浏览器窗口，都点「快速匹配」，确认进入同一局。
 * 窗口会留下来。需要先 npm run dev。
 *
 *   npm run verify:ui
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const launchedPids = [];

const clientUrl = process.env.CLIENT_URL ?? 'http://127.0.0.1:5173/';

function killPid(pid) {
  if (!pid) return;
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } catch {
    // 进程已经退出
  }
}

function closeLeftoverTestWindows() {
  if (process.platform !== 'win32') return;
  const script = `
Get-CimInstance Win32_Process -Filter "name = 'chrome.exe'" |
  Where-Object { $_.CommandLine -like '*fw-verify-ui-*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
`;
  try {
    execFileSync('powershell', ['-NoProfile', '-Command', script], { stdio: 'ignore', windowsHide: true });
  } catch {
    // 没有残留窗口
  }
}

function fail(message) {
  for (const pid of launchedPids) killPid(pid);
  console.error('失败:', message);
  process.exit(1);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function browserPath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const found = candidates.find((item) => existsSync(item));
  if (!found) fail('找不到 Chrome 或 Edge。可设置 CHROME_PATH');
  return found;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function serverUp(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForDebug(port) {
  const versionUrl = `http://127.0.0.1:${port}/json/version`;
  for (let i = 0; i < 40; i++) {
    if (await serverUp(versionUrl)) return;
    await sleep(250);
  }
  fail('浏览器调试端口没有起来');
}

async function launchWindow(positionX) {
  const port = await freePort();
  const profile = path.join(tmpdir(), `fw-verify-ui-${port}`);
  mkdirSync(profile, { recursive: true });
  const chrome = spawn(browserPath(), [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    `--window-size=1100,760`,
    `--window-position=${positionX},40`,
    '--enable-unsafe-swiftshader',
    'about:blank',
  ], { detached: true, stdio: 'ignore' });
  launchedPids.push(chrome.pid);
  chrome.unref();
  await waitForDebug(port);
  const browser = await puppeteer.connect({
    browserURL: `http://127.0.0.1:${port}`,
    defaultViewport: null,
    protocolTimeout: 120000,
  });
  const page = (await browser.pages())[0] ?? await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    window.__fwErrors = [];
    window.addEventListener('error', (event) => {
      window.__fwErrors.push(event.message);
    });
    window.addEventListener('unhandledrejection', (event) => {
      window.__fwErrors.push(String(event.reason));
    });
  });
  await page.goto(clientUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return { browser, page };
}

async function quickMatch(page, label) {
  await page.waitForSelector('#quick-match', { timeout: 30000 });
  try {
    await page.waitForFunction(() => {
      const canvas = document.querySelector('#game-canvas');
      return canvas instanceof HTMLCanvasElement && canvas.width > 300;
    }, { timeout: 90000 });
  } catch {
    const detail = await page.evaluate(() => ({
      errors: window.__fwErrors ?? [],
      href: location.href,
    })).catch(() => ({ errors: [], href: '' }));
    fail(`${label} 游戏没有启动 ${detail.href} ${(detail.errors ?? []).join(' | ')}`);
  }
  await page.click('#quick-match');
  try {
    await page.waitForFunction(
      () => /房间\s+\S+\s+·/.test(document.querySelector('#room-label')?.textContent ?? ''),
      { timeout: 20000 },
    );
  } catch {
    fail(`${label} 快速匹配没有进房`);
  }
}

function readSeat(text) {
  const matched = text.match(/房间\s+(\S+)\s+·\s+(蓝方|红方)/);
  return matched ? { room: matched[1], side: matched[2] } : null;
}

async function waitRoom(page, label) {
  await page.waitForFunction(() => /房间\s+\S+\s+·/.test(document.querySelector('#room-label')?.textContent ?? ''), { timeout: 15000 });
  const roomText = await page.$eval('#room-label', (el) => el.textContent ?? '');
  const seat = readSeat(roomText);
  if (!seat) fail(`${label} 没有进入房间：${roomText}`);
  return seat;
}

async function waitPlaying(page, label) {
  await page.waitForFunction(() => (document.querySelector('#mode-badge')?.textContent ?? '').includes('交战中'), { timeout: 20000 });
  const badge = await page.$eval('#mode-badge', (el) => el.textContent ?? '');
  const roomText = await page.$eval('#room-label', (el) => el.textContent ?? '');
  const seat = readSeat(roomText);
  if (!seat) fail(`${label} 没有进入房间：${roomText}`);
  return { badge, ...seat };
}

closeLeftoverTestWindows();

if (!await serverUp('http://127.0.0.1:2567/health')) {
  fail('对局服务器没开。先运行 npm run dev');
}
if (!await serverUp(clientUrl)) {
  fail(`网页没开：${clientUrl}。先运行 npm run dev`);
}

const left = await launchWindow(40);
const right = await launchWindow(1160);
await quickMatch(left.page, '第一个窗口');
await waitRoom(left.page, '第一个窗口');
await quickMatch(right.page, '第二个窗口');
const seats = await Promise.all([
  waitPlaying(left.page, '第一个窗口'),
  waitPlaying(right.page, '第二个窗口'),
]);

if (seats[0].room !== seats[1].room) {
  fail(`两个窗口不在同一房间：${seats[0].room} / ${seats[1].room}`);
}
const sides = new Set(seats.map((seat) => seat.side));
if (sides.size !== 2) fail(`两边座位相同：${[...sides].join(',')}`);

console.log(JSON.stringify({
  room: seats[0].room,
  sides: seats.map((seat) => seat.side),
  badges: seats.map((seat) => seat.badge),
}, null, 2));
const visible = await Promise.all([left.page, right.page].map(async (page) => page.evaluate(() => ({
  lobbyHidden: document.querySelector('#lobby')?.classList.contains('hidden') ?? false,
  badge: document.querySelector('#mode-badge')?.textContent ?? '',
  room: document.querySelector('#room-label')?.textContent ?? '',
}))));
if (visible.some((item) => !item.lobbyHidden || !item.badge.includes('交战中'))) {
  fail(`页面仍停在大厅：${JSON.stringify(visible)}`);
}
await left.page.waitForFunction(() => {
  const button = document.querySelector('[data-produce="bomber"]');
  return button instanceof HTMLButtonElement && !button.disabled;
}, { timeout: 20000 });
await left.page.click('[data-produce="bomber"]');
await sleep(2500);
const shotDir = tmpdir();
await left.page.screenshot({ path: path.join(shotDir, 'fw-ui-left.png') });
await right.page.screenshot({ path: path.join(shotDir, 'fw-ui-right.png') });
console.log('通过: 两个窗口都点了快速匹配，大厅已关闭，并进入同一局。浏览器保持打开。');
await left.browser.disconnect();
await right.browser.disconnect();
