const statsEl = document.querySelector("#stats");
const historyListEl = document.querySelector("#historyList");
const refreshBtn = document.querySelector("#refreshBtn");
const clearBtn = document.querySelector("#clearBtn");
const exportBtn = document.querySelector("#exportBtn");
const searchInput = document.querySelector("#searchInput");
const categoryFilter = document.querySelector("#categoryFilter");
const statusFilter = document.querySelector("#statusFilter");
const resetFiltersBtn = document.querySelector("#resetFiltersBtn");
const resultSummary = document.querySelector("#resultSummary");
const toastEl = document.querySelector("#toast");
const navLinks = document.querySelectorAll("[data-page-link]");
const pages = document.querySelectorAll("[data-page]");
const categoriesPage = document.querySelector("#categoriesPage");
const activityPage = document.querySelector("#activityPage");
const settingsPage = document.querySelector("#settingsPage");
const aboutPage = document.querySelector("#aboutPage");

let allHistory = [];
let allEvents = [];
let categoryRules = [];
let categoryFolders = {};
let settings = {};
let activePage = "downloads";
let toastTimer = null;
let isSyncing = false;
let currentPage = 1;
let activityFilter = "all";
let activityQuery = "";
let autoRefreshTimer = null;

refreshBtn.addEventListener("click", () => loadHistory({ sync: settings.syncOnRefresh !== false }));
exportBtn.addEventListener("click", () => exportJson(allHistory, "download-history"));
clearBtn.addEventListener("click", clearHistory);
resetFiltersBtn.addEventListener("click", resetFilters);
searchInput.addEventListener("input", () => {
  currentPage = 1;
  renderCurrentView();
});
categoryFilter.addEventListener("change", () => {
  currentPage = 1;
  renderCurrentView();
});
statusFilter.addEventListener("change", () => {
  currentPage = 1;
  renderCurrentView();
});

navLinks.forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    showPage(link.dataset.pageLink);
  });
});

init();

async function init() {
  await loadSettings();
  await Promise.all([
    loadHistory({ sync: settings.syncOnOpen !== false, quiet: true }),
    loadRules(),
    loadCategoryFolders(),
    loadEvents(),
  ]);
  applySettings();
  showPage(location.hash?.replace("#", "") || "downloads");
}

async function loadSettings() {
  const response = await chrome.runtime.sendMessage({ type: "get-settings" });
  settings = response?.settings || {};
}

async function loadRules() {
  const response = await chrome.runtime.sendMessage({ type: "get-rules" });
  categoryRules = response?.rules || [];
}

async function loadCategoryFolders() {
  const response = await chrome.runtime.sendMessage({ type: "get-category-folders" });
  categoryFolders = response?.folders || {};
}

async function loadEvents() {
  const response = await chrome.runtime.sendMessage({ type: "get-events" });
  allEvents = response?.events || [];
}

async function loadHistory({ sync = false, quiet = false } = {}) {
  if (isSyncing) return;
  isSyncing = sync;
  setRefreshState(sync);

  try {
    const response = await chrome.runtime.sendMessage({ type: sync ? "sync-history" : "get-history" });
    if (!response?.ok) throw new Error(response?.error || "Could not load download history.");
    allHistory = response.history || [];
    renderCategoryOptions(allHistory);
    renderCurrentView();
    if (activePage === "categories") renderCategoriesPage();
    if (activePage === "about") renderAboutPage();
    if (sync) await loadEvents();
    if (activePage === "activity") renderActivityPage();
    if (sync && response.failedSyncCount > 0) showToast("Some download statuses could not be updated.", "warning");
    else if (sync && !quiet) showToast("Download statuses synced.", "success");
  } catch (error) {
    showToast(error.message || "Could not refresh history.", "error");
  } finally {
    isSyncing = false;
    setRefreshState(false);
  }
}

function showPage(pageName) {
  activePage = ["downloads", "categories", "activity", "settings", "about"].includes(pageName) ? pageName : "downloads";
  pages.forEach((page) => page.classList.toggle("active", page.dataset.page === activePage));
  navLinks.forEach((link) => {
    const active = link.dataset.pageLink === activePage;
    link.classList.toggle("active", active);
    link.setAttribute("aria-current", active ? "page" : "false");
  });
  location.hash = activePage;

  if (activePage === "categories") renderCategoriesPage();
  if (activePage === "activity") renderActivityPage();
  if (activePage === "settings") renderSettingsPage();
  if (activePage === "about") renderAboutPage();
}

function setRefreshState(syncing) {
  refreshBtn.disabled = syncing;
  refreshBtn.textContent = syncing ? "Syncing..." : "Refresh";
  refreshBtn.setAttribute("aria-busy", String(syncing));
}

function applySettings() {
  document.body.classList.toggle("compactRows", Boolean(settings.compactRows));
  document.body.classList.toggle("hideUrls", settings.showUrls === false);
  setupAutoRefresh();
  renderCurrentView();
}

function setupAutoRefresh() {
  window.clearInterval(autoRefreshTimer);
  const intervals = { "15": 15000, "30": 30000, "60": 60000, "300": 300000 };
  const delay = intervals[String(settings.autoRefreshInterval)];
  if (delay) autoRefreshTimer = window.setInterval(() => loadHistory({ sync: true, quiet: true }), delay);
}

function renderCurrentView() {
  const history = getFilteredHistory();
  resetFiltersBtn.hidden = !hasActiveFilters();
  renderStats(history);
  renderSummary(history);
  renderHistory(history);
}

function hasActiveFilters() {
  return Boolean(searchInput.value.trim() || categoryFilter.value || statusFilter.value);
}

function resetFilters() {
  searchInput.value = "";
  categoryFilter.value = "";
  statusFilter.value = "";
  currentPage = 1;
  renderCurrentView();
}

function getFilteredHistory() {
  const query = searchInput.value.trim().toLowerCase();
  const category = categoryFilter.value;
  const status = statusFilter.value;

  return allHistory.filter((item) => {
    const normalizedStatus = normalizeStatus(item.status);
    const matchesQuery = !query || [item.fileName, item.url, item.category, item.filename, item.fileStateLabel]
      .some((value) => String(value || "").toLowerCase().includes(query));
    const matchesCategory = !category || item.category === category;
    const matchesStatus = !status || normalizedStatus === status;
    return matchesQuery && matchesCategory && matchesStatus;
  });
}

function renderCategoryOptions(history) {
  const selected = categoryFilter.value;
  const categories = [...new Set(history.map((item) => item.category).filter(Boolean))].sort();
  categoryFilter.innerHTML = `<option value="">All categories</option>` + categories
    .map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`)
    .join("");
  categoryFilter.value = categories.includes(selected) ? selected : "";
}

function renderStats(history) {
  const total = history.length;
  const completed = history.filter((item) => normalizeStatus(item.status) === "complete").length;
  const failed = history.filter((item) => normalizeStatus(item.status) === "failed").length;
  const bytes = history.reduce((sum, item) => sum + Number(item.totalBytes || item.fileSize || 0), 0);
  const categories = new Set(history.map((item) => item.category).filter(Boolean));
  const successRate = total ? Math.round((completed / total) * 100) : 0;
  const failureRate = total ? Math.round((failed / total) * 100) : 0;

  statsEl.innerHTML = `
    ${statCard({ label: "Total Downloads", value: total, subtext: "All time", tone: "blue", icon: "download" })}
    ${statCard({ label: "Completed", value: completed, subtext: `${successRate}% success rate`, tone: "green", icon: "check" })}
    ${statCard({ label: "Failed", value: failed, subtext: `${failureRate}% failure rate`, tone: "red", icon: "x" })}
    ${statCard({ label: "Total Size", value: formatBytes(bytes), subtext: `${categories.size} categories`, tone: "purple", icon: "storage" })}
  `;
}

function statCard({ label, value, subtext, tone, icon }) {
  return `
    <article class="statCard ${tone}">
      <div class="statIcon" aria-hidden="true">${iconSvg(icon)}</div>
      <div class="statText"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><p>${escapeHtml(subtext)}</p></div>
      <svg class="sparkline" viewBox="0 0 96 32" aria-hidden="true"><path d="M2 24 C16 20 18 8 32 13 S50 28 62 16 78 5 94 10" /></svg>
    </article>
  `;
}

function renderSummary(history) {
  const total = allHistory.length;
  const rowsPerPage = Number(settings.rowsPerPage || 25);
  const start = history.length ? (currentPage - 1) * rowsPerPage + 1 : 0;
  const end = Math.min(currentPage * rowsPerPage, history.length);
  resultSummary.textContent = history.length ? `Showing ${start} to ${end} of ${history.length} downloads` : total ? "No downloads match your filters" : "No download history yet";
}

function renderHistory(history) {
  if (!history.length) {
    historyListEl.innerHTML = settings.showEmptyState === false ? "" : emptyState("No downloads yet", "Your download history will appear here.", "Use the app to start downloading files.");
    historyListEl.querySelector("[data-empty-refresh]")?.addEventListener("click", () => loadHistory({ sync: true }));
    return;
  }

  const rowsPerPage = Number(settings.rowsPerPage || 25);
  const pageCount = Math.max(1, Math.ceil(history.length / rowsPerPage));
  currentPage = Math.min(currentPage, pageCount);
  const visible = history.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);

  historyListEl.innerHTML = visible.map(renderDownloadRow).join("") + renderPagination(history.length, rowsPerPage, pageCount);
  bindDownloadRowActions();
  bindPagination();
}

function renderDownloadRow(item) {
  const status = normalizeStatus(item.status);
  const openDisabled = !canOpen(item);
  return `
    <article class="downloadRow ${escapeHtml(item.fileState || "unknown")}">
      <div class="fileCell" data-label="File">
        <div class="fileIcon ${escapeHtml(item.category || "Other")}" aria-hidden="true">${fileIcon(item.fileName)}</div>
        <div class="fileText">
          <strong title="${escapeHtml(item.fileName)}">${escapeHtml(item.fileName || "Unknown download")}</strong>
          <span title="${escapeHtml(item.url)}">${escapeHtml(item.url || "No URL recorded")}</span>
          <em class="fileState ${escapeHtml(item.fileState || "unknown")}">${escapeHtml(item.fileStateLabel || "Status unavailable")}</em>
        </div>
      </div>
      <div data-label="Category">${categoryBadge(item.category)}</div>
      <div data-label="Status">${statusBadge(status, item.error)}</div>
      <div class="mono" data-label="Size">${formatBytes(item.totalBytes || item.fileSize)}</div>
      <div class="timeCell" data-label="Time">${formatDate(item.endedAt || item.startedAt)}</div>
      <div class="actions" data-label="Actions">
        <button class="button buttonSmall buttonOpen" data-open="${item.downloadId || item.id}" type="button" ${openDisabled ? "disabled" : ""} aria-label="Open ${escapeHtml(item.fileName || "download")}">Open</button>
        <button class="button buttonIconDanger" data-delete="${item.downloadId || item.id}" type="button" aria-label="Delete ${escapeHtml(item.fileName || "download")}">Delete</button>
      </div>
    </article>
  `;
}

function renderPagination(total, rowsPerPage, pageCount) {
  if (pageCount <= 1) return "";
  const start = (currentPage - 1) * rowsPerPage + 1;
  const end = Math.min(currentPage * rowsPerPage, total);
  return `
    <footer class="tableFooter">
      <span>Showing ${start} to ${end} of ${total} downloads</span>
      <div class="pager">
        <button class="button buttonSmall buttonSecondary" data-page-prev ${currentPage === 1 ? "disabled" : ""}>Previous</button>
        <span>${currentPage} / ${pageCount}</span>
        <button class="button buttonSmall buttonSecondary" data-page-next ${currentPage === pageCount ? "disabled" : ""}>Next</button>
      </div>
    </footer>
  `;
}

function bindPagination() {
  historyListEl.querySelector("[data-page-prev]")?.addEventListener("click", () => {
    currentPage -= 1;
    renderCurrentView();
  });
  historyListEl.querySelector("[data-page-next]")?.addEventListener("click", () => {
    currentPage += 1;
    renderCurrentView();
  });
}

function bindDownloadRowActions() {
  historyListEl.querySelectorAll("[data-open]").forEach((button) => {
    button.addEventListener("click", async () => {
      const response = await chrome.runtime.sendMessage({ type: "open-download", id: Number(button.dataset.open) });
      if (response?.ok) showToast(response.message || "Opening file.", "success");
      else {
        showToast(response?.error || "Could not open file.", "error");
        await loadHistory({ sync: true, quiet: true });
      }
    });
  });

  historyListEl.querySelectorAll("[data-delete]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = Number(button.dataset.delete);
      const item = allHistory.find((entry) => (entry.downloadId || entry.id) === id);
      const fileName = item?.fileName || "this download";
      const confirmDelete = settings.confirmDelete !== false;
      if (confirmDelete && !confirm(`Delete this download from history and remove the file from your device?\n\n${fileName}`)) return;

      button.disabled = true;
      const response = await chrome.runtime.sendMessage({ type: "delete-download-and-history", id });
      if (response?.ok) {
        allHistory = allHistory.filter((entry) => (entry.downloadId || entry.id) !== id);
        renderCategoryOptions(allHistory);
        renderCurrentView();
        await loadEvents();
        if (activePage === "activity") renderActivityPage();
        showToast(response.message || "Deleted.", response.state === "missing" ? "warning" : "success");
      } else {
        button.disabled = false;
        showToast(response?.error || "Could not delete file.", "error");
        await loadHistory({ sync: true, quiet: true });
      }
    });
  });
}

function renderCategoriesPage() {
  const metrics = getCategoryMetrics();
  const totalDownloads = allHistory.length;
  const categorized = allHistory.filter((item) => item.category && item.category !== "Other").length;
  const largest = metrics.slice().sort((a, b) => b.totalBytes - a.totalBytes)[0];
  const other = metrics.find((item) => item.category === "Other")?.count || 0;

  categoriesPage.innerHTML = `
    ${pageHeader("Categories", "Manage download categories and automatic sorting rules.")}
    <section class="miniStats">
      ${miniCard("Total Categories", metrics.length)}
      ${miniCard("Categorized Downloads", categorized)}
      ${miniCard("Largest Category", largest ? largest.category : "None")}
      ${miniCard("Uncategorized", other)}
    </section>
    <section class="panelGrid">${metrics.map(renderCategoryCard).join("")}</section>
    <section class="settingsCard rulesPanel">
      <div class="sectionTitle"><h2>Category Rules</h2><p>Rules are checked before default file-extension sorting.</p></div>
      <form id="ruleForm" class="ruleForm">
        <input type="hidden" id="ruleId">
        <select id="ruleType" aria-label="Rule type">
          <option value="extension">Extension</option>
          <option value="domain">Domain</option>
          <option value="keyword">URL keyword</option>
        </select>
        <input id="rulePattern" placeholder=".exe,.msi or github.com" aria-label="Rule pattern" required>
        <input id="ruleCategory" placeholder="Target category" aria-label="Target category" required>
        <button class="button buttonSecondary" type="submit">Save rule</button>
      </form>
      <div class="ruleList">${categoryRules.map(renderRuleRow).join("")}</div>
      <button id="recategorizeBtn" class="button buttonSecondary" type="button">Re-categorize existing downloads</button>
    </section>
  `;

  categoriesPage.querySelector("#ruleForm").addEventListener("submit", saveRuleFromForm);
  categoriesPage.querySelector("#recategorizeBtn").addEventListener("click", recategorizeDownloads);
  categoriesPage.querySelectorAll("[data-edit-rule]").forEach((button) => button.addEventListener("click", () => fillRuleForm(button.dataset.editRule)));
  categoriesPage.querySelectorAll("[data-delete-rule]").forEach((button) => button.addEventListener("click", () => deleteRule(button.dataset.deleteRule)));
  categoriesPage.querySelectorAll("[data-save-folder]").forEach((button) => button.addEventListener("click", () => saveCategoryFolder(button.dataset.saveFolder)));
}

function getCategoryMetrics() {
  const defaults = ["Installers", "Development", "Images", "Videos", "Documents", "Archives", "Operating Systems", "Other"];
  const names = [...new Set([...defaults, ...allHistory.map((item) => item.category || "Other")])];
  return names.map((category) => {
    const items = allHistory.filter((item) => (item.category || "Other") === category);
    const completed = items.filter((item) => normalizeStatus(item.status) === "complete").length;
    const failed = items.filter((item) => normalizeStatus(item.status) === "failed").length;
    const totalBytes = items.reduce((sum, item) => sum + Number(item.totalBytes || item.fileSize || 0), 0);
    const last = items.slice().sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0))[0];
    return {
      category,
      count: items.length,
      completed,
      failed,
      totalBytes,
      lastTime: last?.endedAt || last?.startedAt,
      targetFolder: categoryFolders[category] || category,
    };
  });
}

function renderCategoryCard(item) {
  return `
    <article class="categoryCard" data-category-card="${escapeHtml(item.category)}">
      <div class="categoryCardTop">${categoryBadge(item.category)}<span>${item.count} downloads</span></div>
      <strong>${formatBytes(item.totalBytes)}</strong>
      <p>${item.completed} completed · ${item.failed} failed</p>
      <p>Last: ${formatDate(item.lastTime)}</p>
      <label class="folderEditor">
        <span>Target folder</span>
        <div>
          <input data-folder-input="${escapeHtml(item.category)}" value="${escapeHtml(item.targetFolder)}" aria-label="Target folder for ${escapeHtml(item.category)}">
          <button class="button buttonSmall buttonSecondary" data-save-folder="${escapeHtml(item.category)}" type="button">Save</button>
        </div>
      </label>
    </article>
  `;
}

async function saveCategoryFolder(category) {
  const input = categoriesPage.querySelector(`[data-folder-input="${cssEscape(category)}"]`);
  if (!input) return;

  const response = await chrome.runtime.sendMessage({
    type: "save-category-folder",
    category,
    folderName: input.value,
  });

  if (!response?.ok) {
    showToast(response?.error || "Invalid folder name.", "error");
    return;
  }

  categoryFolders = response.folders || categoryFolders;
  showToast("Category folder saved.", "success");
  renderCategoriesPage();
}

function renderRuleRow(rule) {
  return `
    <article class="ruleRow">
      <span>${escapeHtml(rule.type)}</span>
      <strong>${escapeHtml(rule.pattern)}</strong>
      ${categoryBadge(rule.category)}
      <div>
        <button class="button buttonSmall buttonSecondary" data-edit-rule="${escapeHtml(rule.id)}" type="button">Edit</button>
        <button class="button buttonSmall buttonIconDanger" data-delete-rule="${escapeHtml(rule.id)}" type="button" ${rule.builtIn ? "disabled" : ""}>Delete</button>
      </div>
    </article>
  `;
}

async function saveRuleFromForm(event) {
  event.preventDefault();
  const rule = {
    id: categoriesPage.querySelector("#ruleId").value || undefined,
    type: categoriesPage.querySelector("#ruleType").value,
    pattern: categoriesPage.querySelector("#rulePattern").value,
    category: categoriesPage.querySelector("#ruleCategory").value,
  };
  const response = await chrome.runtime.sendMessage({ type: "save-rule", rule });
  categoryRules = response.rules || categoryRules;
  showToast("Category rule saved.", "success");
  renderCategoriesPage();
}

function fillRuleForm(id) {
  const rule = categoryRules.find((item) => item.id === id);
  if (!rule) return;
  categoriesPage.querySelector("#ruleId").value = rule.id;
  categoriesPage.querySelector("#ruleType").value = rule.type;
  categoriesPage.querySelector("#rulePattern").value = rule.pattern;
  categoriesPage.querySelector("#ruleCategory").value = rule.category;
}

async function deleteRule(id) {
  if (!confirm("Delete this custom category rule?")) return;
  const response = await chrome.runtime.sendMessage({ type: "delete-rule", id });
  categoryRules = response.rules || categoryRules;
  showToast("Category rule deleted.", "success");
  renderCategoriesPage();
}

async function recategorizeDownloads() {
  const response = await chrome.runtime.sendMessage({ type: "recategorize-history" });
  allHistory = response.history || allHistory;
  renderCategoryOptions(allHistory);
  renderCurrentView();
  renderCategoriesPage();
  showToast("Existing downloads re-categorized.", "success");
}

function renderActivityPage() {
  const events = getFilteredEvents();
  activityPage.innerHTML = `
    ${pageHeader("History", "Timeline of download events and file actions.")}
    <section class="controls activityControls">
      <input id="eventSearch" type="search" placeholder="Search events..." value="${escapeHtml(activityQuery)}">
      <select id="eventFilter">
        ${["all", "started", "completed", "failed", "deleted", "missing", "folder_sorting", "cleared", "synced"].map((type) => `<option value="${type}" ${activityFilter === type ? "selected" : ""}>${eventLabel(type)}</option>`).join("")}
      </select>
    </section>
    <section class="timeline">${renderEventGroups(events)}</section>
  `;
  activityPage.querySelector("#eventSearch").addEventListener("input", (event) => {
    activityQuery = event.target.value;
    renderActivityPage();
  });
  activityPage.querySelector("#eventFilter").addEventListener("change", (event) => {
    activityFilter = event.target.value;
    renderActivityPage();
  });
}

function getFilteredEvents() {
  const query = activityQuery.trim().toLowerCase();
  return allEvents.filter((event) => {
    const matchesType = activityFilter === "all" || event.type === activityFilter;
    const matchesQuery = !query || [event.title, event.detail, event.url, event.type].some((value) => String(value || "").toLowerCase().includes(query));
    return matchesType && matchesQuery;
  });
}

function renderEventGroups(events) {
  if (!events.length) return emptyState("No events yet", "Download activity will appear here.", "Refresh after downloading or deleting files.");
  const groups = {};
  events.forEach((event) => {
    const label = groupDate(event.timestamp);
    groups[label] ||= [];
    groups[label].push(event);
  });
  return Object.entries(groups).map(([label, items]) => `
    <div class="eventGroup"><h2>${escapeHtml(label)}</h2>${items.map(renderEventRow).join("")}</div>
  `).join("");
}

function renderEventRow(event) {
  return `
    <article class="eventRow ${escapeHtml(event.type)}">
      <div class="eventIcon">${eventIcon(event.type)}</div>
      <div><strong>${escapeHtml(event.title)}</strong><p>${escapeHtml(event.detail || event.url || "")}</p></div>
      <time>${formatDate(event.timestamp)}</time>
    </article>
  `;
}

function renderSettingsPage() {
  settingsPage.innerHTML = `
    ${pageHeader("Settings", "Configure tracking, syncing, deletion, and display behavior.")}
    <section class="settingsGrid">
      ${settingsCard("Sync & Tracking", [
        toggleRow("syncOnOpen", "Sync statuses when page opens"),
        toggleRow("syncOnRefresh", "Sync statuses when Refresh is clicked"),
        toggleRow("liveUpdates", "Listen for live browser download changes"),
        selectRow("autoRefreshInterval", "Auto-refresh interval", [["off", "Off"], ["15", "15 seconds"], ["30", "30 seconds"], ["60", "60 seconds"], ["300", "5 minutes"]]),
      ])}
      ${settingsCard("Folder Sorting", [
        toggleRow("folderSortingEnabled", "Save downloads into category folders"),
        toggleRow("autoCreateCategoryFolders", "Create/use category folders automatically"),
        selectRow("unknownCategoryFolder", "Unknown category target", [["Other", "Other"], ["Uncategorized", "Uncategorized"], ["root", "Downloads root"]]),
        `<p class="settingHint">Future downloads use safe relative paths like Images/wallpaper.jpg. Existing files are not moved.</p>`,
        `<button id="previewSortingBtn" class="button buttonSecondary" type="button">Preview sorting rules</button>`,
      ])}
      ${settingsCard("Delete Behavior", [
        toggleRow("confirmDelete", "Ask confirmation before deleting file"),
        `<p class="settingHint">Row Delete removes the physical file and history row. Clear only clears app history. This extension never deletes arbitrary paths.</p>`,
        toggleRow("allowLegacyHistoryRemove", "Allow legacy entries to be removed from history only"),
      ])}
      ${settingsCard("History Retention", [
        selectRow("retentionDays", "Keep records", [["forever", "Forever"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]),
        `<button id="cleanOldBtn" class="button buttonSecondary" type="button">Clean old records now</button>`,
      ])}
      ${settingsCard("Display", [
        toggleRow("compactRows", "Compact rows"),
        toggleRow("showUrls", "Show URLs under filenames"),
        toggleRow("showEmptyState", "Show empty state panel"),
        selectRow("rowsPerPage", "Rows per page", [["5", "5"], ["10", "10"], ["25", "25"], ["50", "50"]]),
      ])}
      ${settingsCard("Export", [
        `<button id="exportFullBtn" class="button buttonSecondary" type="button">Export full JSON</button>`,
        `<button id="exportFilteredBtn" class="button buttonSecondary" type="button">Export filtered downloads</button>`,
        `<button id="copyDiagnosticsBtn" class="button buttonSecondary" type="button">Copy diagnostics JSON</button>`,
      ])}
      ${settingsCard("Danger Zone", [
        `<button id="settingsClearBtn" class="button buttonDanger" type="button">Clear app history</button>`,
        `<button id="resetSettingsBtn" class="button buttonDanger" type="button">Reset settings to defaults</button>`,
      ])}
    </section>
  `;
  bindSettingsControls();
}

function settingsCard(title, rows) {
  return `<section class="settingsCard"><h2>${escapeHtml(title)}</h2>${rows.join("")}</section>`;
}

function toggleRow(key, label) {
  return `<label class="toggleRow"><span>${escapeHtml(label)}</span><input data-setting="${key}" type="checkbox" ${settings[key] ? "checked" : ""}></label>`;
}

function selectRow(key, label, options) {
  return `<label class="selectRow"><span>${escapeHtml(label)}</span><select data-setting="${key}">${options.map(([value, text]) => `<option value="${value}" ${String(settings[key]) === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
}

function bindSettingsControls() {
  settingsPage.querySelectorAll("[data-setting]").forEach((control) => {
    control.addEventListener("change", async () => {
      const key = control.dataset.setting;
      const value = control.type === "checkbox" ? control.checked : control.value;
      settings = (await chrome.runtime.sendMessage({ type: "save-settings", settings: { [key]: value } })).settings;
      applySettings();
      showToast("Setting saved.", "success");
    });
  });
  settingsPage.querySelector("#cleanOldBtn").addEventListener("click", async () => {
    const response = await chrome.runtime.sendMessage({ type: "clean-old-records" });
    showToast(`${response.removed || 0} old records removed.`, "success");
    await loadHistory({ sync: false });
  });
  settingsPage.querySelector("#previewSortingBtn").addEventListener("click", previewSortingRules);
  settingsPage.querySelector("#exportFullBtn").addEventListener("click", () => exportJson(allHistory, "download-history-full"));
  settingsPage.querySelector("#exportFilteredBtn").addEventListener("click", () => exportJson(getFilteredHistory(), "download-history-filtered"));
  settingsPage.querySelector("#copyDiagnosticsBtn").addEventListener("click", copyDiagnostics);
  settingsPage.querySelector("#settingsClearBtn").addEventListener("click", clearHistory);
  settingsPage.querySelector("#resetSettingsBtn").addEventListener("click", async () => {
    const response = await chrome.runtime.sendMessage({ type: "reset-settings" });
    settings = response.settings;
    applySettings();
    renderSettingsPage();
    showToast("Settings reset.", "success");
  });
}

async function previewSortingRules() {
  const button = settingsPage.querySelector("#previewSortingBtn");
  button.disabled = true;

  try {
    const response = await chrome.runtime.sendMessage({ type: "preview-sorting" });
    if (!response?.ok) throw new Error(response?.error || "Could not preview sorting rules.");

    let panel = settingsPage.querySelector("#sortingPreview");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "sortingPreview";
      panel.className = "sortingPreview";
      button.insertAdjacentElement("afterend", panel);
    }

    panel.innerHTML = `
      <h3>Sorting preview</h3>
      ${response.preview.map((item) => `
        <article>
          <span>${escapeHtml(item.fileName)}</span>
          <strong>${escapeHtml(item.applied ? item.filename : item.reason)}</strong>
          ${categoryBadge(item.category)}
        </article>
      `).join("")}
    `;
    showToast("Sorting preview updated.", "success");
  } catch (error) {
    showToast(error.message || "Could not preview sorting rules.", "error");
  } finally {
    button.disabled = false;
  }
}

async function renderAboutPage() {
  const diagnostics = (await chrome.runtime.sendMessage({ type: "get-diagnostics" })).diagnostics;
  aboutPage.innerHTML = `
    ${pageHeader("About", "Information about this download manager extension.")}
    <section class="aboutGrid">
      ${infoCard("App", [`App name: IDM Auto Sorter`, `UI name: Internet Download Manager`, `Version: ${diagnostics.version}`])}
      ${infoCard("Runtime", [`Storage type: ${diagnostics.storageType}`, `Browser: ${diagnostics.userAgent}`])}
      ${infoCard("Permissions", diagnostics.permissions.map((permission) => `Permission: ${permission}`))}
      ${infoCard("Privacy", [
        "Download metadata is stored locally in extension storage.",
        "Files are deleted only through the browser downloads API after user confirmation.",
        "No arbitrary filesystem paths are deleted.",
      ])}
      ${infoCard("Debug", [
        `Total stored downloads: ${diagnostics.totalDownloads}`,
        `Total events: ${diagnostics.totalEvents}`,
        `Total category rules: ${diagnostics.totalCategoryRules}`,
        `Last sync time: ${diagnostics.lastSyncTime ? formatDate(diagnostics.lastSyncTime) : "Never"}`,
      ])}
    </section>
    <section class="settingsCard">
      <h2>Debug actions</h2>
      <button id="aboutCopyBtn" class="button buttonSecondary" type="button">Copy debug info</button>
      <button id="aboutExportBtn" class="button buttonSecondary" type="button">Export diagnostics JSON</button>
    </section>
  `;
  aboutPage.querySelector("#aboutCopyBtn").addEventListener("click", () => copyToClipboard(JSON.stringify(diagnostics, null, 2), "Debug info copied."));
  aboutPage.querySelector("#aboutExportBtn").addEventListener("click", () => exportJson(diagnostics, "idm-diagnostics"));
}

function infoCard(title, rows) {
  return `<article class="infoCard"><h2>${escapeHtml(title)}</h2>${rows.map((row) => `<p>${escapeHtml(row)}</p>`).join("")}</article>`;
}

async function clearHistory() {
  if (!confirm("Clear app history? This will not delete physical files.")) return;
  await chrome.runtime.sendMessage({ type: "clear-history" });
  allHistory = [];
  renderCategoryOptions(allHistory);
  renderCurrentView();
  await loadEvents();
  if (activePage === "activity") renderActivityPage();
  showToast("History cleared.", "success");
}

function pageHeader(title, subtitle) {
  return `<header class="topbar pageHeader"><div class="titleBlock"><span class="eyebrow">IDM Auto Sorter</span><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div></header>`;
}

function miniCard(label, value) {
  return `<article class="miniCard"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`;
}

function canOpen(item) {
  return normalizeStatus(item.status) === "complete" && item.fileState === "exists";
}

function categoryBadge(category) {
  const safeCategory = category || "Other";
  return `<span class="badge categoryBadge ${categoryTone(safeCategory)}">${escapeHtml(safeCategory)}</span>`;
}

function statusBadge(status, error) {
  const labels = { complete: "Completed", failed: "Failed", in_progress: "In Progress", started: "Started", missing: "Missing" };
  const icons = { complete: "✓", failed: "×", in_progress: "↻", started: "•", missing: "!" };
  const title = error ? ` title="${escapeHtml(error)}"` : "";
  return `<span class="badge statusBadge ${escapeHtml(status)}"${title}>${icons[status] || "•"} ${escapeHtml(labels[status] || "Status unavailable")}</span>`;
}

function categoryTone(category) {
  const normalized = category.toLowerCase();
  if (normalized.includes("installer")) return "blue";
  if (normalized.includes("development") || normalized.includes("video")) return "purple";
  if (normalized.includes("image") || normalized.includes("audio")) return "green";
  if (normalized.includes("operating")) return "orange";
  if (normalized.includes("archive")) return "yellow";
  if (normalized.includes("document")) return "blue";
  return "gray";
}

function fileIcon(fileName) {
  const ext = String(fileName || "").split(".").pop()?.toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif", "ico", "svg"].includes(ext)) return "IMG";
  if (["zip", "rar", "7z", "iso"].includes(ext)) return "ZIP";
  if (["exe", "msi"].includes(ext)) return "EXE";
  if (["mp4", "mkv", "mov", "webm"].includes(ext)) return "VID";
  if (["mp3", "wav", "flac"].includes(ext)) return "AUD";
  if (["pdf", "doc", "docx", "txt"].includes(ext)) return "DOC";
  return "FILE";
}

function emptyState(title, line1, line2) {
  return `<section class="emptyState"><div class="emptyIcon" aria-hidden="true">${iconSvg("download")}</div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(line1)}</p><p>${escapeHtml(line2)}</p><button class="button buttonSecondary" data-empty-refresh type="button">Refresh</button></section>`;
}

function exportJson(data, baseName) {
  try {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    link.href = url;
    link.download = `${baseName}-${stamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast("JSON exported.", "success");
  } catch (error) {
    showToast(error.message || "Could not export JSON.", "error");
  }
}

async function copyDiagnostics() {
  const diagnostics = (await chrome.runtime.sendMessage({ type: "get-diagnostics" })).diagnostics;
  await copyToClipboard(JSON.stringify(diagnostics, null, 2), "Diagnostics copied.");
}

async function copyToClipboard(text, message) {
  await navigator.clipboard.writeText(text);
  showToast(message, "success");
}

function showToast(message, type = "success") {
  window.clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.className = `toast ${type}`;
  toastEl.hidden = false;
  toastTimer = window.setTimeout(() => { toastEl.hidden = true; }, 4200);
}

function iconSvg(name) {
  const icons = {
    download: '<svg viewBox="0 0 24 24"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 18h14" /></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6" /></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>',
    storage: '<svg viewBox="0 0 24 24"><path d="M4 7c0-2 3.6-3.5 8-3.5S20 5 20 7s-3.6 3.5-8 3.5S4 9 4 7zm0 0v5c0 2 3.6 3.5 8 3.5s8-1.5 8-3.5V7m-16 5v5c0 2 3.6 3.5 8 3.5s8-1.5 8-3.5v-5" /></svg>',
  };
  return icons[name] || icons.download;
}

function eventIcon(type) {
  const icons = { started: "↓", completed: "✓", failed: "×", deleted: "⌫", missing: "!", folder_sorting: "↳", cleared: "—", synced: "↻" };
  return icons[type] || "•";
}

function eventLabel(type) {
  return type === "all" ? "All events" : type.replace(/_/g, " ");
}

function groupDate(value) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return "Earlier";
}

function normalizeStatus(status) {
  if (status === "complete" || status === "completed") return "complete";
  if (status === "failed" || status === "interrupted") return "failed";
  if (status === "in_progress" || status === "downloading") return "in_progress";
  if (status === "missing" || status === "unavailable") return "missing";
  return status || "started";
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (!value) return "Unknown";
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let scaled = value / 1024;
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${scaled.toFixed(scaled >= 10 ? 1 : 2)} ${units[unit]}`;
}

function formatDate(value) {
  if (!value) return "Unknown";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
}

function cssEscape(value) {
  if (window.CSS?.escape) return CSS.escape(String(value));
  return String(value).replace(/["\\]/g, "\\$&");
}
