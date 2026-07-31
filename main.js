const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const path = require('path');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0e0f13',
    frame: false,
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false
    }
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  // mainWindow.webContents.openDevTools({ mode: 'detach' });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

function getSenderWindow(event) {
  return BrowserWindow.fromWebContents(event.sender) || mainWindow;
}

ipcMain.on('win:minimize', (event) => getSenderWindow(event)?.minimize());
ipcMain.on('win:maximize', (event) => {
  const win = getSenderWindow(event);
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('win:close', (event) => getSenderWindow(event)?.close());

const MEDIA_PATTERN = /https?:\\?\/\\?\/[^\s"'<>]+?\.(?:m3u8|mp4|webm)(?:\?[^\s"'<>]*)?/gi;

function decodeHtml(value = '') {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMediaUrl(value, baseUrl) {
  if (!value) return null;
  let url = value.replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
  try {
    url = new URL(url, baseUrl).href;
    for (let depth = 0; depth < 3; depth += 1) {
      const parsed = new URL(url);
      const nested = ['url', 'src', 'file', 'playurl'].map((key) => parsed.searchParams.get(key)).find(Boolean);
      if (!nested || !/^https?:\/\//i.test(nested)) break;
      url = new URL(nested, url).href;
    }
    const parsed = new URL(url);
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    if (parsed.pathname !== '/') parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'from', 'spm'].forEach((key) => parsed.searchParams.delete(key));
    parsed.searchParams.sort();
    url = parsed.href;
    return /\.(?:m3u8|mp4|webm)(?:$|[?#])/i.test(url) ? url : null;
  } catch (_) {
    return null;
  }
}

async function fetchPage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/vnd.apple.mpegurl,video/*;q=0.9,*/*;q=0.8'
      }
    });
    if (!response.ok) throw new Error(`网站返回 HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 8 * 1024 * 1024) throw new Error('网页内容超过 8MB，已停止解析');
    const contentType = response.headers.get('content-type') || '';
    const charset = contentType.match(/charset=([^;\s]+)/i)?.[1] || 'utf-8';
    let text;
    try { text = new TextDecoder(charset).decode(bytes); } catch (_) { text = new TextDecoder('utf-8').decode(bytes); }
    return { text, finalUrl: response.url, contentType };
  } finally {
    clearTimeout(timer);
  }
}

function extractPage(html, pageUrl) {
  const titleMatch = html.match(/<meta[^>]+(?:property|name)=["']og:title["'][^>]+content=["']([^"']+)/i)
    || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = decodeHtml(titleMatch?.[1] || '未命名电视剧').replace(/[-_|].*$/, '').trim();
  const media = new Set();
  const normalizedHtml = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
  for (const match of normalizedHtml.matchAll(MEDIA_PATTERN)) {
    const url = normalizeMediaUrl(match[0], pageUrl);
    if (url) media.add(url);
  }
  const attrPattern = /(?:src|href|data-src|data-url|data-video)\s*=\s*["']([^"']+)["']/gi;
  for (const match of normalizedHtml.matchAll(attrPattern)) {
    const url = normalizeMediaUrl(match[1], pageUrl);
    if (url) media.add(url);
  }

  const episodeLinks = [];
  const anchorPattern = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of normalizedHtml.matchAll(anchorPattern)) {
    const name = decodeHtml(match[2]);
    if (!/(?:第\s*\d+\s*集|\d+\s*集|episode\s*\d+|ep\s*\d+)/i.test(name)) continue;
    try {
      const url = new URL(match[1], pageUrl).href;
      if (/^https?:\/\//i.test(url)) episodeLinks.push({ name, url });
    } catch (_) {}
  }
  return { title, media: [...media], episodeLinks };
}

ipcMain.handle('series:scrape', async (_event, sourceUrl) => {
  if (!/^https?:\/\//i.test(sourceUrl || '')) throw new Error('请输入以 http:// 或 https:// 开头的网站地址');
  const root = await fetchPage(sourceUrl);
  if (/\.(?:m3u8|mp4|webm)(?:$|[?#])/i.test(root.finalUrl) || /(?:mpegurl|video\/)/i.test(root.contentType)) {
    return { title: '未分类', episodes: [{ name: '第1集', url: root.finalUrl }] };
  }

  const parsed = extractPage(root.text, root.finalUrl);
  const uniqueLinks = [...new Map(parsed.episodeLinks.map((item) => [item.url, item])).values()].slice(0, 60);
  const results = await Promise.allSettled(uniqueLinks.map(async (item) => {
    const page = await fetchPage(item.url);
    const detail = extractPage(page.text, page.finalUrl);
    return detail.media[0] ? { name: item.name, url: detail.media[0] } : null;
  }));
  const namedEpisodes = results
    .filter((result) => result.status === 'fulfilled' && result.value)
    .map((result) => result.value);
  const episodes = namedEpisodes.length
    ? namedEpisodes
    : parsed.media.map((url, index) => ({ name: `第${index + 1}集`, url }));
  const seenUrls = new Set();
  const seenNames = new Set();
  const deduped = episodes.filter((item) => {
    const name = decodeHtml(item.name).replace(/\s+/g, '').toLowerCase();
    if (seenUrls.has(item.url) || seenNames.has(name)) return false;
    seenUrls.add(item.url);
    seenNames.add(name);
    return true;
  });
  if (!deduped.length) throw new Error('未识别到视频直链。该网站可能使用动态加载、登录验证或防爬机制');
  return { title: parsed.title, episodes: deduped };
});
