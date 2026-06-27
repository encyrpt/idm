const categories = {
  Installers: [".exe", ".msi", ".msix", ".msixbundle", ".appx", ".appxbundle"],
  Archives: [".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz"],
  Images: [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".svg", ".ico"],
  Videos: [".mp4", ".mkv", ".mov", ".avi", ".wmv", ".webm", ".m4v"],
  Audio: [".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"],
  Documents: [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".rtf", ".md", ".csv"],
  Config: [".ovpn", ".conf", ".cfg", ".ini", ".json", ".yaml", ".yml", ".toml", ".xml"],
  "Operating Systems": [".iso", ".img"],
  Torrents: [".torrent", ".magnet"],
};

const HISTORY_KEY = "downloadHistory";
const EVENTS_KEY = "downloadEvents";
const RULES_KEY = "categoryRules";
const SETTINGS_KEY = "idmSettings";
const CATEGORY_FOLDERS_KEY = "categoryFolders";
const MAX_HISTORY_ITEMS = 500;
const MAX_EVENT_ITEMS = 500;
const activeDownloads = new Map();

const defaultSettings = {
  syncOnOpen: true,
  syncOnRefresh: true,
  liveUpdates: true,
  autoRefreshInterval: "off",
  confirmDelete: true,
  allowLegacyHistoryRemove: true,
  retentionDays: "forever",
  compactRows: false,
  showUrls: true,
  showEmptyState: true,
  rowsPerPage: 25,
  folderSortingEnabled: true,
  autoCreateCategoryFolders: true,
  unknownCategoryFolder: "Other",
};

const defaultCategoryFolders = {
  Installers: "Installers",
  Archives: "Archives",
  Images: "Images",
  Videos: "Videos",
  Audio: "Audio",
  Documents: "Documents",
  Development: "Development",
  Config: "Config",
  "Operating Systems": "Operating Systems",
  Torrents: "Torrents",
  Other: "Other",
};

const defaultCategoryRules = [
  { id: "default-installers", type: "extension", pattern: ".exe,.msi,.msix,.msixbundle,.appx,.appxbundle", category: "Installers", builtIn: true },
  { id: "default-archives", type: "extension", pattern: ".zip,.rar,.7z,.tar,.gz,.bz2,.xz", category: "Archives", builtIn: true },
  { id: "default-images", type: "extension", pattern: ".jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff,.heic,.svg,.ico", category: "Images", builtIn: true },
  { id: "default-videos", type: "extension", pattern: ".mp4,.mkv,.mov,.avi,.wmv,.webm,.m4v", category: "Videos", builtIn: true },
  { id: "default-documents", type: "extension", pattern: ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.md,.csv", category: "Documents", builtIn: true },
  { id: "default-os", type: "extension", pattern: ".iso,.img", category: "Operating Systems", builtIn: true },
  { id: "default-dev", type: "domain", pattern: "github.com,aka.ms,npmjs.com", category: "Development", builtIn: true },
];

chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
  (async () => {
    const fileName = getFileName(downloadItem);
    const rules = await getCategoryRules();
    const settings = await getSettings();
    const folderMap = await getCategoryFolders();
    const category = getCategoryForDownload(fileName, downloadItem.finalUrl || downloadItem.url || "", rules);
    const sortResult = getSuggestedFilename({ category, fileName, settings, folderMap });
    const historyItem = createHistoryItem(downloadItem, {
      fileName,
      category,
      filename: sortResult.filename,
      targetFolder: sortResult.targetFolder,
      folderSortingApplied: sortResult.applied,
    });

    activeDownloads.set(downloadItem.id, historyItem);
    await saveHistoryItem(historyItem);
    await logEventOnce(`started-${downloadItem.id}`, "started", "Download started", fileName, downloadItem.finalUrl || downloadItem.url || "");
    await logFolderSortingEvent(downloadItem.id, fileName, category, sortResult);

    suggest({
      filename: sortResult.filename,
      conflictAction: "uniquify",
    });
  })();

  return true;
});

chrome.downloads.onChanged.addListener((delta) => {
  getSettings().then((settings) => {
    if (!settings.liveUpdates) return;
    updateDownloadFromBrowser(delta.id).catch(() => {
      const item = activeDownloads.get(delta.id);
      if (!item) return;

      if (delta.state?.current === "interrupted") {
        item.status = "failed";
        item.error = delta.error?.current || "interrupted";
        item.endedAt = new Date().toISOString();
        item.fileState = "unavailable";
        item.fileStateLabel = "Status unavailable";
        saveHistoryItem(item);
      }
    });
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "get-history") {
    getHistoryWithFileState().then((history) => sendResponse({ ok: true, history }));
    return true;
  }

  if (message.type === "sync-history") {
    syncHistory()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "delete-download-and-history" && typeof message.id === "number") {
    deleteDownloadAndHistory(message.id)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "delete-history-item" && typeof message.id === "number") {
    deleteHistoryItem(message.id).then(() => sendResponse({ ok: true, message: "History entry removed." }));
    return true;
  }

  if (message.type === "clear-history") {
    clearHistory().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "open-download" && typeof message.id === "number") {
    openDownload(message.id)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "get-settings") {
    getSettings().then((settings) => sendResponse({ ok: true, settings }));
    return true;
  }

  if (message.type === "save-settings") {
    saveSettings(message.settings || {}).then((settings) => sendResponse({ ok: true, settings }));
    return true;
  }

  if (message.type === "reset-settings") {
    chrome.storage.local.set({ [SETTINGS_KEY]: defaultSettings }, () => sendResponse({ ok: true, settings: defaultSettings }));
    return true;
  }

  if (message.type === "get-rules") {
    getCategoryRules().then((rules) => sendResponse({ ok: true, rules }));
    return true;
  }

  if (message.type === "save-rule") {
    saveCategoryRule(message.rule).then((rules) => sendResponse({ ok: true, rules }));
    return true;
  }

  if (message.type === "delete-rule") {
    deleteCategoryRule(message.id).then((rules) => sendResponse({ ok: true, rules }));
    return true;
  }

  if (message.type === "get-category-folders") {
    getCategoryFolders().then((folders) => sendResponse({ ok: true, folders }));
    return true;
  }

  if (message.type === "save-category-folder") {
    saveCategoryFolder(message.category, message.folderName)
      .then((folders) => sendResponse({ ok: true, folders }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "preview-sorting") {
    getSortingPreview().then((preview) => sendResponse({ ok: true, preview }));
    return true;
  }

  if (message.type === "recategorize-history") {
    recategorizeHistory().then((result) => sendResponse({ ok: true, ...result }));
    return true;
  }

  if (message.type === "clean-old-records") {
    cleanOldRecords().then((result) => sendResponse({ ok: true, ...result }));
    return true;
  }

  if (message.type === "get-events") {
    getEvents().then((events) => sendResponse({ ok: true, events }));
    return true;
  }

  if (message.type === "get-diagnostics") {
    getDiagnostics().then((diagnostics) => sendResponse({ ok: true, diagnostics }));
    return true;
  }

  return false;
});

function createHistoryItem(downloadItem, overrides = {}) {
  const fileName = overrides.fileName || getFileName(downloadItem);
  const category = overrides.category || getCategory(fileName);
  const browserStatus = mapDownloadStatus(downloadItem);

  return {
    id: downloadItem.id,
    downloadId: downloadItem.id,
    fileName,
    category,
    url: downloadItem.finalUrl || downloadItem.url || "",
    filename: overrides.filename || normalizedFilename(downloadItem.filename || `${category}/${fileName}`),
    targetFolder: overrides.targetFolder || null,
    folderSortingApplied: Boolean(overrides.folderSortingApplied),
    status: browserStatus.status,
    totalBytes: getTotalBytes(downloadItem),
    bytesReceived: downloadItem.bytesReceived || 0,
    fileSize: downloadItem.fileSize || null,
    mime: downloadItem.mime || null,
    paused: Boolean(downloadItem.paused),
    state: downloadItem.state || "in_progress",
    exists: downloadItem.exists,
    startedAt: downloadItem.startTime || new Date().toISOString(),
    endedAt: downloadItem.endTime || null,
    danger: downloadItem.danger || "safe",
    error: downloadItem.error || null,
    fileState: browserStatus.fileState,
    fileStateLabel: browserStatus.fileStateLabel,
  };
}

async function updateDownloadFromBrowser(id) {
  const downloadItem = await findBrowserDownload(id);
  if (!downloadItem) {
    const history = await getHistory();
    const existing = history.find((item) => getDownloadId(item) === id);
    if (!existing) return null;
    const unavailable = markUnavailable(existing);
    await saveHistoryItem(unavailable);
    await logStateTransition(existing, unavailable);
    return unavailable;
  }

  const existing = activeDownloads.get(id) || (await getHistory()).find((item) => getDownloadId(item) === id) || {};
  const synced = mergeHistoryWithDownload(existing, downloadItem);
  activeDownloads.set(id, synced);
  await saveHistoryItem(synced);
  await logStateTransition(existing, synced);

  if (synced.status === "complete" || synced.status === "failed" || synced.status === "missing") {
    activeDownloads.delete(id);
  }

  return synced;
}

function mergeHistoryWithDownload(existing, downloadItem) {
  const browserStatus = mapDownloadStatus(downloadItem);
  const fileName = downloadItem.filename
    ? normalizedFilename(downloadItem.filename).split("/").pop()
    : existing.fileName || getFileName(downloadItem);

  return {
    ...existing,
    id: existing.id ?? downloadItem.id,
    downloadId: getDownloadId(existing) ?? downloadItem.id,
    fileName: sanitizeFileName(fileName || "download"),
    category: existing.category || getCategory(fileName || "download"),
    url: downloadItem.finalUrl || downloadItem.url || existing.url || "",
    filename: normalizedFilename(downloadItem.filename || existing.filename || ""),
    targetFolder: existing.targetFolder || null,
    folderSortingApplied: Boolean(existing.folderSortingApplied),
    status: browserStatus.status,
    totalBytes: getTotalBytes(downloadItem) ?? existing.totalBytes ?? null,
    bytesReceived: downloadItem.bytesReceived ?? existing.bytesReceived ?? 0,
    fileSize: downloadItem.fileSize || existing.fileSize || null,
    mime: downloadItem.mime || existing.mime || null,
    paused: Boolean(downloadItem.paused),
    state: downloadItem.state || existing.state || null,
    exists: downloadItem.exists,
    startedAt: downloadItem.startTime || existing.startedAt || new Date().toISOString(),
    endedAt: downloadItem.endTime || existing.endedAt || null,
    danger: downloadItem.danger || existing.danger || "safe",
    error: downloadItem.error || existing.error || null,
    fileState: browserStatus.fileState,
    fileStateLabel: browserStatus.fileStateLabel,
  };
}

async function logStateTransition(oldItem, newItem) {
  if (!oldItem || normalizeStatus(oldItem.status) !== normalizeStatus(newItem.status)) {
    if (newItem.status === "complete") {
      await logEventOnce(`complete-${getDownloadId(newItem)}`, "completed", "Download completed", newItem.fileName, newItem.url);
    } else if (newItem.status === "failed") {
      await logEventOnce(`failed-${getDownloadId(newItem)}-${newItem.error || "interrupted"}`, "failed", "Download failed", newItem.fileName, newItem.error || newItem.url);
    } else if (newItem.status === "missing") {
      await logEventOnce(`missing-${getDownloadId(newItem)}`, "missing", "File missing", newItem.fileName, newItem.url);
    }
  }
}

function mapDownloadStatus(downloadItem) {
  if (!downloadItem) {
    return { status: "missing", fileState: "unavailable", fileStateLabel: "Status unavailable" };
  }

  if (downloadItem.exists === false) {
    return { status: "missing", fileState: "missing", fileStateLabel: "File missing" };
  }

  if (downloadItem.state === "complete") {
    return { status: "complete", fileState: "exists", fileStateLabel: "File exists" };
  }

  if (downloadItem.state === "interrupted") {
    return { status: "failed", fileState: "unavailable", fileStateLabel: "Interrupted" };
  }

  return {
    status: "in_progress",
    fileState: "incomplete",
    fileStateLabel: downloadItem.paused ? "Paused" : "In progress",
  };
}

function markUnavailable(item) {
  return {
    ...item,
    downloadId: getDownloadId(item),
    status: item.status === "complete" ? "missing" : item.status || "missing",
    exists: false,
    fileState: "unavailable",
    fileStateLabel: getDownloadId(item) ? "Status unavailable" : "Legacy entry",
  };
}

function getFileName(downloadItem) {
  const rawName = downloadItem.filename || getNameFromUrl(downloadItem.finalUrl || downloadItem.url) || "download";
  const parts = normalizedFilename(rawName).split("/");
  return sanitizeFileName(parts[parts.length - 1] || "download");
}

function getNameFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const parts = decodeURIComponent(parsed.pathname).split("/");
    return parts[parts.length - 1];
  } catch {
    return "";
  }
}

function getCategory(fileName) {
  const lowerName = fileName.toLowerCase();
  const dotIndex = lowerName.lastIndexOf(".");
  const extension = dotIndex >= 0 ? lowerName.slice(dotIndex) : "";

  for (const [category, extensions] of Object.entries(categories)) {
    if (extensions.includes(extension)) return category;
  }

  return "Other";
}

function getCategoryForDownload(fileName, rawUrl, rules) {
  const extension = getExtension(fileName);
  const url = String(rawUrl || "").toLowerCase();
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = "";
  }

  for (const rule of rules) {
    const patterns = splitPatterns(rule.pattern);
    if (rule.type === "extension" && patterns.includes(extension)) return rule.category;
    if (rule.type === "domain" && patterns.some((pattern) => host.includes(pattern))) return rule.category;
    if (rule.type === "keyword" && patterns.some((pattern) => url.includes(pattern))) return rule.category;
  }

  return getCategory(fileName);
}

function getSuggestedFilename({ category, fileName, settings, folderMap }) {
  const safeFileName = sanitizeFileName(fileName);

  if (!settings.folderSortingEnabled || !settings.autoCreateCategoryFolders) {
    return {
      filename: safeFileName,
      targetFolder: null,
      applied: false,
      reason: "Folder sorting disabled",
    };
  }

  const categoryName = category || "Other";
  const unknownMode = settings.unknownCategoryFolder || "Other";
  if (categoryName === "Other" && unknownMode === "root") {
    return {
      filename: safeFileName,
      targetFolder: null,
      applied: false,
      reason: "Unknown category uses Downloads root",
    };
  }

  const rawFolderName = categoryName === "Other" && unknownMode === "Uncategorized"
    ? "Uncategorized"
    : folderMap[categoryName] || defaultCategoryFolders[categoryName] || categoryName || "Other";
  const safeFolderName = sanitizeFolderName(rawFolderName);

  if (!isSafeRelativeFolder(safeFolderName)) {
    return {
      filename: safeFileName,
      targetFolder: null,
      applied: false,
      reason: "Invalid folder name rejected",
      invalidFolderName: rawFolderName,
    };
  }

  return {
    filename: `${safeFolderName}/${safeFileName}`,
    targetFolder: safeFolderName,
    applied: true,
    reason: "Folder sorting applied",
  };
}

async function logFolderSortingEvent(downloadId, fileName, category, sortResult) {
  if (sortResult.invalidFolderName) {
    await logEventOnce(
      `folder-invalid-${downloadId}`,
      "folder_sorting",
      "Invalid folder name rejected",
      `${sortResult.invalidFolderName} for ${fileName}`
    );
    return;
  }

  if (!sortResult.applied) {
    await logEventOnce(
      `folder-skipped-${downloadId}`,
      "folder_sorting",
      "Folder sorting skipped",
      `${fileName}: ${sortResult.reason}`
    );
    return;
  }

  await logEventOnce(
    `folder-applied-${downloadId}`,
    "folder_sorting",
    "Folder sorting applied",
    `Download saved under category folder: ${category} -> ${sortResult.filename}`
  );
}

function getExtension(fileName) {
  const lowerName = String(fileName || "").toLowerCase();
  const dotIndex = lowerName.lastIndexOf(".");
  return dotIndex >= 0 ? lowerName.slice(dotIndex) : "";
}

function splitPatterns(pattern) {
  return String(pattern || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function sanitizeFileName(fileName) {
  return String(fileName)
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim() || "download";
}

function sanitizeFolderName(folderName) {
  return String(folderName || "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\.+/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

function isSafeRelativeFolder(folderName) {
  if (!folderName) return false;
  if (folderName === "." || folderName === "..") return false;
  if (folderName.includes("..")) return false;
  if (folderName.includes("/") || folderName.includes("\\")) return false;
  if (/^[a-zA-Z]:/.test(folderName)) return false;
  return true;
}

function normalizedFilename(filename) {
  return String(filename || "").replace(/\\/g, "/");
}

function getTotalBytes(downloadItem) {
  return downloadItem.totalBytes > 0
    ? downloadItem.totalBytes
    : downloadItem.fileSize > 0
      ? downloadItem.fileSize
      : null;
}

async function saveHistoryItem(item) {
  const history = await getHistory();
  const itemDownloadId = getDownloadId(item);
  const existingIndex = history.findIndex((entry) => getDownloadId(entry) === itemDownloadId);
  const cleanItem = sanitizeHistoryItem(item);

  if (existingIndex >= 0) history[existingIndex] = cleanItem;
  else history.unshift(cleanItem);

  history.sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0));
  await chrome.storage.local.set({ [HISTORY_KEY]: history.slice(0, MAX_HISTORY_ITEMS) });
}

function sanitizeHistoryItem(item) {
  return {
    id: item.id,
    downloadId: getDownloadId(item),
    fileName: item.fileName,
    category: item.category,
    url: item.url,
    filename: item.filename,
    targetFolder: item.targetFolder || null,
    folderSortingApplied: Boolean(item.folderSortingApplied),
    status: item.status,
    totalBytes: item.totalBytes,
    bytesReceived: item.bytesReceived,
    fileSize: item.fileSize,
    mime: item.mime,
    paused: item.paused,
    state: item.state,
    exists: item.exists,
    startedAt: item.startedAt,
    endedAt: item.endedAt,
    danger: item.danger,
    error: item.error,
    fileState: item.fileState,
    fileStateLabel: item.fileStateLabel,
  };
}

function getHistory() {
  return chrome.storage.local.get({ [HISTORY_KEY]: [] }).then((result) => result[HISTORY_KEY]);
}

async function getHistoryWithFileState() {
  const history = await getHistory();
  return Promise.all(history.map(enrichHistoryItem));
}

async function enrichHistoryItem(item) {
  const downloadId = getDownloadId(item);
  if (typeof downloadId !== "number") {
    return { ...item, fileState: "legacy", fileStateLabel: "Legacy entry" };
  }

  const downloadItem = await findBrowserDownload(downloadId);
  return downloadItem ? mergeHistoryWithDownload(item, downloadItem) : markUnavailable(item);
}

async function syncHistory() {
  const history = await getHistory();
  let failedSyncCount = 0;
  const syncedHistory = [];

  for (const item of history) {
    const downloadId = getDownloadId(item);
    if (typeof downloadId !== "number") {
      syncedHistory.push({ ...item, fileState: "legacy", fileStateLabel: "Legacy entry" });
      continue;
    }

    try {
      const downloadItem = await findBrowserDownload(downloadId);
      const synced = downloadItem ? mergeHistoryWithDownload(item, downloadItem) : markUnavailable(item);
      await logStateTransition(item, synced);
      syncedHistory.push(synced);
    } catch {
      failedSyncCount += 1;
      syncedHistory.push(item);
    }
  }

  syncedHistory.sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0));
  await chrome.storage.local.set({ [HISTORY_KEY]: syncedHistory.slice(0, MAX_HISTORY_ITEMS) });
  await logEvent("synced", "Status sync completed", `${syncedHistory.length} downloads checked`);

  return { history: syncedHistory.slice(0, MAX_HISTORY_ITEMS), failedSyncCount };
}

async function deleteHistoryItem(id) {
  const history = await getHistory();
  await chrome.storage.local.set({
    [HISTORY_KEY]: history.filter((entry) => getDownloadId(entry) !== id),
  });
}

async function clearHistory() {
  await chrome.storage.local.set({ [HISTORY_KEY]: [] });
  await logEvent("cleared", "History cleared", "App history was cleared. Files were not deleted.");
}

async function deleteDownloadAndHistory(id) {
  const history = await getHistory();
  const entry = history.find((item) => getDownloadId(item) === id);
  if (!entry) throw new Error("History entry was not found.");
  if (typeof getDownloadId(entry) !== "number") throw new Error("This legacy entry has no browser download ID.");

  const downloadItem = await findBrowserDownload(id);
  if (!downloadItem || downloadItem.exists === false) {
    await deleteHistoryItem(id);
    await logEvent("missing", "File was already missing", entry.fileName, entry.url);
    return { deletedFile: false, removedHistory: true, state: "missing", message: "File was already missing; history entry removed." };
  }

  if (downloadItem.state === "in_progress") throw new Error("Download is incomplete. Finish or cancel it before deleting the file.");

  await removeBrowserDownloadFile(id);
  await deleteHistoryItem(id);
  await logEvent("deleted", "File deleted from disk", entry.fileName, entry.url);
  return { deletedFile: true, removedHistory: true, state: "deleted", message: "File deleted from disk and history entry removed." };
}

async function openDownload(id) {
  const downloadItem = await findBrowserDownload(id);
  if (!downloadItem || downloadItem.exists === false) throw new Error("File is missing or no longer available in browser download history.");
  if (downloadItem.state !== "complete") throw new Error("This download is not complete yet.");
  await openBrowserDownload(id);
  return { message: "Opening file." };
}

function getDownloadId(item) {
  return typeof item.downloadId === "number" ? item.downloadId : item.id;
}

function findBrowserDownload(id) {
  return new Promise((resolve, reject) => {
    chrome.downloads.search({ id }, (results) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(results?.[0] || null);
    });
  });
}

function removeBrowserDownloadFile(id) {
  return new Promise((resolve, reject) => {
    chrome.downloads.removeFile(id, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

function openBrowserDownload(id) {
  return new Promise((resolve, reject) => {
    try {
      chrome.downloads.open(id);
      resolve();
    } catch (error) {
      reject(error);
    }
  });
}

async function getSettings() {
  const result = await chrome.storage.local.get({ [SETTINGS_KEY]: defaultSettings });
  return { ...defaultSettings, ...(result[SETTINGS_KEY] || {}) };
}

async function saveSettings(settings) {
  const merged = { ...defaultSettings, ...(await getSettings()), ...settings };
  await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
  return merged;
}

async function getCategoryRules() {
  const result = await chrome.storage.local.get({ [RULES_KEY]: null });
  return result[RULES_KEY] || defaultCategoryRules;
}

async function getCategoryFolders() {
  const result = await chrome.storage.local.get({ [CATEGORY_FOLDERS_KEY]: null });
  const stored = result[CATEGORY_FOLDERS_KEY] || {};
  const merged = { ...defaultCategoryFolders, ...stored };

  for (const [category, folderName] of Object.entries(merged)) {
    const safeFolderName = sanitizeFolderName(folderName || category);
    merged[category] = isSafeRelativeFolder(safeFolderName)
      ? safeFolderName
      : defaultCategoryFolders[category] || "Other";
  }

  return merged;
}

async function saveCategoryFolder(category, folderName) {
  const safeCategory = String(category || "").trim();
  const safeFolderName = sanitizeFolderName(folderName);

  if (!safeCategory) throw new Error("Category name is required.");
  if (!isSafeRelativeFolder(safeFolderName)) {
    await logEvent("folder_sorting", "Invalid folder name rejected", `${folderName || ""} for ${safeCategory}`);
    throw new Error("Invalid folder name. Use a single relative folder name without slashes, drive letters, or '..'.");
  }

  const folders = await getCategoryFolders();
  folders[safeCategory] = safeFolderName;
  await chrome.storage.local.set({ [CATEGORY_FOLDERS_KEY]: folders });
  await logEvent("folder_sorting", "Category folder updated", `${safeCategory} -> ${safeFolderName}`);
  return folders;
}

async function getSortingPreview() {
  const [settings, folderMap, rules] = await Promise.all([
    getSettings(),
    getCategoryFolders(),
    getCategoryRules(),
  ]);
  const examples = [
    { fileName: "FACEITInstaller_64.exe", url: "https://example.com/FACEITInstaller_64.exe" },
    { fileName: "project_assets.rar", url: "https://example.com/project_assets.rar" },
    { fileName: "wallpaper.jpg", url: "https://example.com/wallpaper.jpg" },
    { fileName: "ubuntu.iso", url: "https://ubuntu.com/download/ubuntu.iso" },
    { fileName: "unknown-download.bin", url: "https://example.com/unknown-download.bin" },
  ];

  return examples.map((example) => {
    const category = getCategoryForDownload(example.fileName, example.url, rules);
    const suggestion = getSuggestedFilename({
      category,
      fileName: example.fileName,
      settings,
      folderMap,
    });
    return { ...example, category, ...suggestion };
  });
}

async function saveCategoryRule(rule) {
  rule = rule || {};
  const rules = await getCategoryRules();
  const index = rules.findIndex((item) => item.id === rule.id);
  const existingRule = index >= 0 ? rules[index] : null;
  const nextRule = {
    id: rule.id || `rule-${Date.now()}`,
    type: rule.type || "extension",
    pattern: String(rule.pattern || "").trim(),
    category: String(rule.category || "Other").trim() || "Other",
    builtIn: Boolean(existingRule?.builtIn || rule.builtIn),
  };
  if (index >= 0) rules[index] = nextRule;
  else rules.push(nextRule);
  await chrome.storage.local.set({ [RULES_KEY]: rules });
  return rules;
}

async function deleteCategoryRule(id) {
  const rules = await getCategoryRules();
  const filtered = rules.filter((rule) => rule.id !== id || rule.builtIn);
  await chrome.storage.local.set({ [RULES_KEY]: filtered });
  return filtered;
}

async function recategorizeHistory() {
  const history = await getHistory();
  const rules = await getCategoryRules();
  const updated = history.map((item) => ({
    ...item,
    category: getCategoryForDownload(item.fileName || "", item.url || "", rules),
  }));
  await chrome.storage.local.set({ [HISTORY_KEY]: updated });
  await logEvent("synced", "Downloads re-categorized", `${updated.length} records updated`);
  return { history: updated };
}

async function cleanOldRecords() {
  const settings = await getSettings();
  const days = settings.retentionDays;
  if (days === "forever") return { removed: 0 };

  const cutoff = Date.now() - Number(days) * 24 * 60 * 60 * 1000;
  const history = await getHistory();
  const events = await getEvents();
  const nextHistory = history.filter((item) => new Date(item.startedAt || item.endedAt || 0).getTime() >= cutoff);
  const nextEvents = events.filter((item) => new Date(item.timestamp || 0).getTime() >= cutoff);
  await chrome.storage.local.set({ [HISTORY_KEY]: nextHistory, [EVENTS_KEY]: nextEvents });
  return { removed: history.length - nextHistory.length };
}

async function getEvents() {
  const result = await chrome.storage.local.get({ [EVENTS_KEY]: [] });
  return result[EVENTS_KEY];
}

async function logEvent(type, title, detail = "", url = "") {
  const events = await getEvents();
  events.unshift({
    id: `event-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    type,
    title,
    detail,
    url,
    timestamp: new Date().toISOString(),
  });
  await chrome.storage.local.set({ [EVENTS_KEY]: events.slice(0, MAX_EVENT_ITEMS) });
}

async function logEventOnce(key, type, title, detail = "", url = "") {
  const events = await getEvents();
  if (events.some((event) => event.key === key)) return;
  events.unshift({
    id: `event-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    key,
    type,
    title,
    detail,
    url,
    timestamp: new Date().toISOString(),
  });
  await chrome.storage.local.set({ [EVENTS_KEY]: events.slice(0, MAX_EVENT_ITEMS) });
}

async function getDiagnostics() {
  const [history, events, rules, settings, folders] = await Promise.all([
    getHistory(),
    getEvents(),
    getCategoryRules(),
    getSettings(),
    getCategoryFolders(),
  ]);
  return {
    appName: "IDM Auto Sorter",
    uiName: "Internet Download Manager",
    version: chrome.runtime.getManifest().version,
    userAgent: navigator.userAgent,
    storageType: "Chrome extension storage",
    permissions: chrome.runtime.getManifest().permissions || [],
    totalDownloads: history.length,
    totalEvents: events.length,
    totalCategoryRules: rules.length,
    totalCategoryFolders: Object.keys(folders).length,
    lastSyncTime: events.find((event) => event.type === "synced")?.timestamp || null,
    settings,
    categoryFolders: folders,
  };
}

function normalizeStatus(status) {
  if (status === "complete" || status === "completed") return "complete";
  if (status === "failed" || status === "interrupted") return "failed";
  if (status === "in_progress" || status === "downloading") return "in_progress";
  if (status === "missing" || status === "unavailable") return "missing";
  return status || "started";
}
