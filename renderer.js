// ---------- 状态 ----------
const STORAGE_KEY = "watchvideo_playlist_v1";
let playlist = [];
let currentIndex = -1;
let isDraggingProgress = false;
let hls = null;
let hlsErrorShown = false;
let selectedSpeed = 1;
let holdTimer = null;
let holdSpeedActive = false;
let holdKey = null;
const collapsedSeries = new Set();

// ---------- DOM ----------
const $ = (sel) => document.querySelector(sel);
const video = $("#video");
const placeholder = $("#placeholder");
const placeholderTitle = $("#placeholderTitle");
const placeholderDetail = $("#placeholderDetail");
const episodeListEl = $("#episodeList");
const addForm = $("#addForm");
const nameInput = $("#nameInput");
const urlInput = $("#urlInput");
const addBtn = $("#addBtn");
const importStatus = $("#importStatus");
const toggleSidebarBtn = $("#toggleSidebar");
const sidebar = $("#sidebar");

const playBtn = $("#playBtn");
const prevBtn = $("#prevBtn");
const nextBtn = $("#nextBtn");
const muteBtn = $("#muteBtn");
const volumeSlider = $("#volumeSlider");
const speedSelect = $("#speedSelect");
const speedToast = $("#speedToast");
const fullscreenBtn = $("#fullscreenBtn");
const progressBar = $("#progressBar");
const progressFill = $("#progressFill");
const progressThumb = $("#progressThumb");
const currentTimeEl = $("#currentTime");
const durationEl = $("#durationTime");
const titleCurrent = $("#titleCurrent");
const debugConsole = $("#debugConsole");
const debugConsoleOutput = $("#debugConsoleOutput");
const debugToggleBtn = $("#debugToggleBtn");
const debugClearBtn = $("#debugClearBtn");

const minBtn = $("#minBtn");
const maxBtn = $("#maxBtn");
const closeBtn = $("#closeBtn");

// ---------- 持久化 ----------
function loadPlaylist() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = raw ? JSON.parse(raw) : [];
    const normalized = Array.isArray(saved)
      ? saved
        .filter((ep) => ep && typeof ep === "object")
        .map((ep) => ({ ...ep, series: ep.series || "未分类" }))
        .filter((ep) => typeof ep.name === "string" && typeof ep.url === "string" && ep.name.trim() && ep.url.trim())
      : [];
    const seenUrls = new Set();
    const seenEpisodes = new Set();
    playlist = normalized.filter((ep) => {
      const urlIdentity = getUrlIdentity(ep.url);
      const number = getEpisodeNumber(ep.name);
      const episodeIdentity = `${ep.series}\n${Number.isFinite(number) ? number : String(ep.name).trim().toLowerCase()}`;
      if (!urlIdentity || seenUrls.has(urlIdentity) || seenEpisodes.has(episodeIdentity)) return false;
      seenUrls.add(urlIdentity);
      seenEpisodes.add(episodeIdentity);
      return true;
    });
    if (playlist.length !== normalized.length) savePlaylist();
  } catch (e) {
    playlist = [];
  }
}

function savePlaylist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(playlist));
}

function getUrlIdentity(input) {
  let value = getMediaUrl(String(input || ""));
  try {
    const parsed = new URL(value);
    parsed.hash = "";
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "from", "spm"].forEach((key) => parsed.searchParams.delete(key));
    parsed.hostname = parsed.hostname.toLowerCase();
    if (parsed.pathname !== "/") parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    parsed.searchParams.sort();
    value = parsed.href;
  } catch (_) {}
  return value;
}

function writeDebug(message, type = "info", url = "") {
  const line = document.createElement("div");
  line.className = `debug-line ${type}`;
  const now = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  const time = document.createElement("span");
  time.className = "debug-time";
  time.textContent = now;
  const content = document.createElement("span");
  content.className = "debug-message";
  content.textContent = message;
  line.append(time, content);
  if (url) {
    const link = document.createElement("a");
    link.href = url;
    link.textContent = url;
    link.title = url;
    line.appendChild(link);
  }
  debugConsoleOutput.appendChild(line);
  debugConsoleOutput.scrollTop = debugConsoleOutput.scrollHeight;
  console.log(`[链接分析] ${message}`, url || "");
}

function showDebugConsole() {
  debugConsole.classList.add("show");
  debugToggleBtn.classList.add("active");
}

// ---------- 渲染剧集列表 ----------
function getEpisodeNumber(name) {
  const text = String(name || "");
  const match = text.match(/第\s*(\d+(?:\.\d+)?)\s*(?:集|话|期)/i)
    || text.match(/(?:episode|ep)\s*[-_:：]?\s*(\d+(?:\.\d+)?)/i)
    || text.match(/(\d+(?:\.\d+)?)\s*(?:集|话|期)/i)
    || text.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

function compareEpisodes(a, b) {
  const numberDiff = getEpisodeNumber(a.ep.name) - getEpisodeNumber(b.ep.name);
  return Number.isFinite(numberDiff) && numberDiff !== 0
    ? numberDiff
    : String(a.ep.name).localeCompare(String(b.ep.name), "zh-CN", { numeric: true });
}

function renderList() {
  episodeListEl.innerHTML = "";
  if (playlist.length === 0) {
    episodeListEl.innerHTML = '<div class="list-empty">还没有添加电视剧<br/>请在上方粘贴网页或视频直链</div>';
    return;
  }
  const groups = new Map();
  playlist.forEach((ep, idx) => {
    const series = ep.series || "未分类";
    if (!groups.has(series)) groups.set(series, []);
    groups.get(series).push({ ep, idx });
  });
  groups.forEach((episodes, series) => {
    episodes.sort(compareEpisodes);
    const isCollapsed = collapsedSeries.has(series);
    const group = document.createElement("section");
    group.className = "series-group" + (isCollapsed ? " collapsed" : "");
    group.innerHTML = `<button class="series-title" type="button"><span class="series-arrow">⌄</span><strong>${escapeHtml(series)}</strong><small>${episodes.length} 集</small></button>`;
    const list = document.createElement("div");
    list.className = "series-episodes";
    episodes.forEach(({ ep, idx }) => {
      const item = document.createElement("div");
      item.className = "episode-item" + (idx === currentIndex ? " active" : "");
      item.innerHTML = `<span class="ep-name">${escapeHtml(ep.name)}</span><button class="ep-del" data-idx="${idx}" title="删除">✕</button>`;
      item.addEventListener("click", (e) => {
        if (!e.target.classList.contains("ep-del")) playIndex(idx);
      });
      item.querySelector(".ep-del").addEventListener("click", (e) => {
        e.stopPropagation();
        removeEpisode(idx);
      });
      list.appendChild(item);
    });
    group.querySelector(".series-title").addEventListener("click", () => {
      if (collapsedSeries.has(series)) collapsedSeries.delete(series);
      else collapsedSeries.add(series);
      group.classList.toggle("collapsed");
    });
    group.appendChild(list);
    episodeListEl.appendChild(group);
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// ---------- 增删 ----------
addForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const requestedName = nameInput.value.trim();
  const url = urlInput.value.trim();
  if (!url) return;
  addBtn.disabled = true;
  addBtn.textContent = "正在识别…";
  importStatus.className = "import-status loading";
  importStatus.textContent = "正在读取网页和剧集链接，请稍候";
  try {
    const directMedia = /\.(?:m3u8|mp4|webm)(?:$|[?#])/i.test(getMediaUrl(url));
    const result = directMedia
      ? { title: requestedName || "未分类", episodes: [{ name: `第${playlist.filter((ep) => ep.series === (requestedName || "未分类")).length + 1}集`, url }] }
      : await window.seriesApi.scrape(url);
    const series = requestedName || result.title || "未分类";
    writeDebug(`识别到《${series}》，共分析出 ${result.episodes?.length || 0} 条链接`, "success");
    (result.episodes || []).forEach((ep, index) => {
      writeDebug(`[${index + 1}] ${ep.name || "未命名剧集"}`, "link", getMediaUrl(ep.url || ""));
    });
    const existingUrls = new Set(playlist.map((ep) => getUrlIdentity(ep.url)));
    const existingEpisodes = new Set(
      playlist
        .filter((ep) => (ep.series || "未分类") === series)
        .map((ep) => {
          const number = getEpisodeNumber(ep.name);
          return Number.isFinite(number) ? String(number) : String(ep.name).trim().toLowerCase();
        })
    );
    const added = [];
    for (const ep of result.episodes || []) {
      if (!ep.url) continue;
      const name = ep.name || `第${added.length + 1}集`;
      const identity = getUrlIdentity(ep.url);
      const number = getEpisodeNumber(name);
      const episodeIdentity = Number.isFinite(number) ? String(number) : String(name).trim().toLowerCase();
      if (!identity || existingUrls.has(identity) || existingEpisodes.has(episodeIdentity)) continue;
      existingUrls.add(identity);
      existingEpisodes.add(episodeIdentity);
      added.push({ series, name, url: getMediaUrl(ep.url), sourceUrl: url });
    }
    if (!added.length) throw new Error("没有发现新的剧集，链接可能已经添加过");
    const firstIndex = playlist.length;
    playlist.push(...added);
    savePlaylist();
    renderList();
    importStatus.className = "import-status success";
    importStatus.textContent = `已添加《${series}》共 ${added.length} 集`;
    writeDebug(`去重后成功添加 ${added.length} 集`, "success");
    nameInput.value = "";
    urlInput.value = "";
    if (currentIndex === -1) playIndex(firstIndex);
  } catch (error) {
    importStatus.className = "import-status error";
    importStatus.textContent = error.message || "网页识别失败";
    writeDebug(error.message || "网页识别失败", "error");
  } finally {
    addBtn.disabled = false;
    addBtn.textContent = "识别并添加";
  }
});

function removeEpisode(idx) {
  playlist.splice(idx, 1);
  if (idx === currentIndex) {
    currentIndex = -1;
    resetPlayer();
    showPlaceholder("还没有选择剧集", "请从右侧列表选择一集，或在“我的剧集”中添加视频直链");
    titleCurrent.textContent = "未播放";
  } else if (idx < currentIndex) {
    currentIndex -= 1;
  }
  savePlaylist();
  renderList();
}

// ---------- 播放控制 ----------
function resetPlayer() {
  video.pause();
  if (hls) {
    hls.destroy();
    hls = null;
  }
  video.removeAttribute("src");
  video.load();
  video.style.display = "none";
}

function showPlaceholder(title, detail) {
  placeholderTitle.textContent = title;
  placeholderDetail.textContent = detail;
  placeholder.style.display = "flex";
}

function showVideo() {
  placeholder.style.display = "none";
  video.style.display = "block";
}

function startPlayback() {
  showVideo();
  video.play().catch((error) => {
    showPlaceholder("视频无法自动播放", error.message || "请点击播放按钮重试");
  });
}

function getMediaUrl(input) {
  const value = String(input || "").trim();
  try {
    const parsed = new URL(value);
    const nestedUrl = parsed.searchParams.get("url");
    if (nestedUrl && /^https?:\/\//i.test(nestedUrl)) return nestedUrl;
  } catch (_) {
    return value;
  }
  return value;
}

function playIndex(idx) {
  if (idx < 0 || idx >= playlist.length) return;
  currentIndex = idx;
  const ep = playlist[idx];
  const url = getMediaUrl(ep.url);
  resetPlayer();
  titleCurrent.textContent = ep.name;
  showPlaceholder("正在加载视频…", "如果长时间没有响应，请确认地址是视频直链而不是网页地址");

  const isHls = /\.m3u8(?:$|[?#])/i.test(url);
  if (isHls && window.Hls && window.Hls.isSupported()) {
    hls = new window.Hls({ enableWorker: true });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.MANIFEST_PARSED, startPlayback);
    hls.on(window.Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      const status = data.response && data.response.code;
      const detail = status === 404
        ? "服务器返回 404，该视频直链已失效或文件不存在"
        : status === 403
          ? "服务器返回 403，该地址需要鉴权或存在防盗链限制"
          : `HLS 加载失败${status ? `（HTTP ${status}）` : ""}，请确认地址仍然有效`;
      hlsErrorShown = true;
      showPlaceholder("视频加载失败", detail);
      hls.destroy();
      hls = null;
    });
  } else {
    video.src = url;
    video.addEventListener("canplay", startPlayback, { once: true });
    video.load();
  }
  renderList();
}

prevBtn.addEventListener("click", () => {
  if (currentIndex > 0) playIndex(currentIndex - 1);
});

nextBtn.addEventListener("click", () => {
  if (currentIndex < playlist.length - 1) playIndex(currentIndex + 1);
});

video.addEventListener("ended", () => {
  if (currentIndex < playlist.length - 1) {
    playIndex(currentIndex + 1);
  }
});

  video.addEventListener("error", () => {
  if (hls || currentIndex < 0 || hlsErrorShown) return;
  const messages = {
    1: "视频加载被中止",
    2: "网络错误或地址已失效",
    3: "视频格式或编码无法解码",
    4: "地址不是可播放的视频直链，或服务器拒绝访问"
  };
  const detail = video.error ? messages[video.error.code] : "未知播放错误";
  showPlaceholder("视频播放失败", detail);
});

playBtn.addEventListener("click", togglePlay);
video.addEventListener("click", togglePlay);

function hasLoadedMedia() {
  return currentIndex >= 0 && (Boolean(video.src) || Boolean(hls) || video.readyState > 0);
}

function togglePlay() {
  if (!hasLoadedMedia()) return;
  if (video.paused) {
    video.play();
  } else {
    video.pause();
  }
}

video.addEventListener("play", () => {
  playBtn.innerHTML = "&#9208;";
});
video.addEventListener("pause", () => {
  playBtn.innerHTML = "&#9654;";
});

// ---------- 音量 ----------
volumeSlider.addEventListener("input", () => {
  video.volume = volumeSlider.value / 100;
  video.muted = false;
  updateMuteIcon();
});

muteBtn.addEventListener("click", () => {
  video.muted = !video.muted;
  updateMuteIcon();
});

function updateMuteIcon() {
  if (video.muted || video.volume === 0) {
    muteBtn.innerHTML = "&#128263;";
  } else if (video.volume < 0.5) {
    muteBtn.innerHTML = "&#128265;";
  } else {
    muteBtn.innerHTML = "&#128266;";
  }
}

// ---------- 倍速 ----------
speedSelect.addEventListener("change", () => {
  selectedSpeed = Number(speedSelect.value) || 1;
  if (!holdSpeedActive) video.playbackRate = selectedSpeed;
});

function startHoldSpeed(key) {
  if (holdSpeedActive || !video.src) return;
  holdSpeedActive = true;
  holdKey = key;
  video.playbackRate = 2;
  speedToast.classList.add("show", key === "ArrowLeft" ? "rewind" : "forward");
  speedToast.textContent = key === "ArrowLeft" ? "◀ 2倍速播放中" : "2倍速播放中 ▶";
}

function stopHoldSpeed(key) {
  clearTimeout(holdTimer);
  holdTimer = null;
  if (!holdSpeedActive || (key && key !== holdKey)) return;
  holdSpeedActive = false;
  holdKey = null;
  video.playbackRate = selectedSpeed;
  speedToast.classList.remove("show", "rewind", "forward");
}

// ---------- 进度条 ----------
function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

video.addEventListener("timeupdate", () => {
  if (isDraggingProgress) return;
  updateProgressUI();
});

video.addEventListener("loadedmetadata", updateProgressUI);
video.addEventListener("durationchange", updateProgressUI);

function getPlayableDuration() {
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
  if (video.seekable.length) {
    const end = video.seekable.end(video.seekable.length - 1);
    if (Number.isFinite(end) && end > 0) return end;
  }
  return 0;
}

function updateProgressUI() {
  const duration = getPlayableDuration();
  const currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  const pct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  progressFill.style.width = `${pct}%`;
  progressThumb.style.left = `${pct}%`;
  currentTimeEl.textContent = formatTime(currentTime);
  durationEl.textContent = formatTime(duration);
}

function seekFromEvent(e) {
  const rect = progressBar.getBoundingClientRect();
  if (rect.width <= 0) return;
  const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  const duration = getPlayableDuration();
  if (duration > 0) {
    const nextTime = pct * duration;
    video.currentTime = nextTime;
    currentTimeEl.textContent = formatTime(nextTime);
  }
  progressFill.style.width = `${pct * 100}%`;
  progressThumb.style.left = `${pct * 100}%`;
}

progressBar.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  isDraggingProgress = true;
  progressBar.setPointerCapture(e.pointerId);
  seekFromEvent(e);
});
progressBar.addEventListener("pointermove", (e) => {
  if (isDraggingProgress) seekFromEvent(e);
});
progressBar.addEventListener("pointerup", (e) => {
  if (progressBar.hasPointerCapture(e.pointerId)) progressBar.releasePointerCapture(e.pointerId);
  isDraggingProgress = false;
  seekFromEvent(e);
});
progressBar.addEventListener("pointercancel", () => {
  isDraggingProgress = false;
});

// ---------- 全屏 ----------
fullscreenBtn.addEventListener("click", () => {
  const wrap = $("#videoWrap");
  if (!document.fullscreenElement) {
    wrap.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen();
  }
});

// ---------- 侧边栏折叠 ----------
toggleSidebarBtn.addEventListener("click", () => {
  sidebar.classList.toggle("collapsed");
});

// ---------- 调试控制台 ----------
debugToggleBtn.addEventListener("click", () => {
  const visible = debugConsole.classList.toggle("show");
  debugToggleBtn.classList.toggle("active", visible);
});

debugClearBtn.addEventListener("click", () => {
  debugConsoleOutput.innerHTML = '<div class="debug-line muted"><span class="debug-time">--:--:--</span><span class="debug-message">Console 已清空</span></div>';
});

// ---------- 窗口控制 ----------
minBtn.addEventListener("click", () => window.winctl?.minimize());
maxBtn.addEventListener("click", () => window.winctl?.maximize());
closeBtn.addEventListener("click", () => window.winctl?.close());

// ---------- 键盘快捷键 ----------
function isEditableTarget(target) {
  return target instanceof HTMLElement
    && (target.matches("input, textarea, select, button, a") || target.isContentEditable);
}

document.addEventListener("keydown", (e) => {
  if (isEditableTarget(e.target)) return;
  switch (e.code) {
    case "Space":
      e.preventDefault();
      togglePlay();
      break;
    case "ArrowRight":
    case "ArrowLeft":
      e.preventDefault();
      if (!e.repeat && !holdTimer && !holdSpeedActive) {
        holdKey = e.code;
        holdTimer = setTimeout(() => startHoldSpeed(e.code), 350);
      }
      break;
    case "ArrowUp":
      e.preventDefault();
      video.volume = Math.min(1, video.volume + 0.05);
      volumeSlider.value = Math.round(video.volume * 100);
      updateMuteIcon();
      break;
    case "ArrowDown":
      e.preventDefault();
      video.volume = Math.max(0, video.volume - 0.05);
      volumeSlider.value = Math.round(video.volume * 100);
      updateMuteIcon();
      break;
  }
});

document.addEventListener("keyup", (e) => {
  if (e.code !== "ArrowLeft" && e.code !== "ArrowRight") return;
  if (e.code !== holdKey) return;
  const wasHold = holdSpeedActive;
  stopHoldSpeed(e.code);
  if (!wasHold && video.src) {
    const duration = getPlayableDuration();
    const nextTime = video.currentTime + (e.code === "ArrowRight" ? 5 : -5);
    video.currentTime = Math.max(0, duration > 0 ? Math.min(duration, nextTime) : nextTime);
    updateProgressUI();
  }
});

window.addEventListener("blur", () => stopHoldSpeed());

// ---------- 初始化 ----------
loadPlaylist();
renderList();
video.volume = volumeSlider.value / 100;
updateMuteIcon();
