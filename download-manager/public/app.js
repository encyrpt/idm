const API = "";

const urlInput = document.querySelector("#urlInput");
const addBtn = document.querySelector("#addBtn");
const refreshBtn = document.querySelector("#refreshBtn");
const organizeBtn = document.querySelector("#organizeBtn");
const taskList = document.querySelector("#taskList");

addBtn.addEventListener("click", addDownload);
refreshBtn.addEventListener("click", loadTasks);
organizeBtn.addEventListener("click", () => post("/api/organize", {}));
urlInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") addDownload();
});

loadTasks();
setInterval(loadTasks, 1500);

async function addDownload() {
  const url = urlInput.value.trim();
  if (!url) return;
  addBtn.disabled = true;
  try {
    await post("/api/download", { url });
    urlInput.value = "";
    await loadTasks();
  } catch (error) {
    alert(error.message);
  } finally {
    addBtn.disabled = false;
  }
}

async function loadTasks() {
  const response = await fetch(`${API}/api/tasks`);
  const tasks = await response.json();
  renderTasks(tasks);
}

function renderTasks(tasks) {
  if (!tasks.length) {
    taskList.innerHTML = `<div class="empty">No downloads yet.</div>`;
    return;
  }

  taskList.innerHTML = tasks
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((task) => {
      const percent = task.totalBytes ? Math.min(100, Math.round((task.receivedBytes / task.totalBytes) * 100)) : 0;
      const statusClass = task.status === "failed" ? "failed" : "";
      return `
        <article class="task">
          <div class="name">
            <strong title="${escapeHtml(task.fileName)}">${escapeHtml(task.fileName)}</strong>
            <span class="muted" title="${escapeHtml(task.url)}">${escapeHtml(task.url)}</span>
          </div>
          <div class="status ${statusClass}">
            ${escapeHtml(task.status)}
            ${task.error ? `<span class="muted">${escapeHtml(task.error)}</span>` : ""}
          </div>
          <div>
            <div>${formatBytes(task.receivedBytes)}${task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : ""}</div>
            <div class="muted">${formatBytes(task.speedBytesPerSec)}/s</div>
          </div>
          <div>
            <div class="progressOuter"><div class="progressInner" style="width:${percent}%"></div></div>
            <div class="actions">
              <button onclick="taskAction('${task.id}', 'pause')">Pause</button>
              <button onclick="taskAction('${task.id}', 'resume')">Resume</button>
              <button onclick="taskAction('${task.id}', 'cancel')">Cancel</button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

async function taskAction(id, action) {
  await post(`/api/tasks/${id}/${action}`, {});
  await loadTasks();
}

async function post(path, body) {
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed: ${response.status}`);
  return data;
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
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

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[char]);
}
