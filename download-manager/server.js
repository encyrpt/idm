const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const childProcess = require("child_process");

const HOST = "127.0.0.1";
const PORT = Number(process.env.LDM_PORT || 8765);
const DOWNLOAD_DIR = process.env.LDM_DOWNLOAD_DIR || "F:\\Downloads";
const ORGANIZER_SCRIPT = process.env.LDM_ORGANIZER || path.join(DOWNLOAD_DIR, "_Automation", "Organize-Downloads.ps1");

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const DATA_DIR = path.join(ROOT_DIR, "data");
const TASKS_FILE = path.join(DATA_DIR, "tasks.json");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

const tasks = new Map();

loadTasks();

const server = http.createServer(async (req, res) => {
  try {
    setCorsHeaders(res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "GET" && reqUrl.pathname === "/api/tasks") {
      sendJson(res, 200, Array.from(tasks.values()).map(publicTask));
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/api/download") {
      const body = await readJson(req);
      const task = createTask(body.url);
      saveTasks();
      startTask(task.id);
      sendJson(res, 201, publicTask(task));
      return;
    }

    const taskActionMatch = reqUrl.pathname.match(/^\/api\/tasks\/([^/]+)\/(pause|resume|cancel|retry)$/);
    if (req.method === "POST" && taskActionMatch) {
      const [, taskId, action] = taskActionMatch;
      const task = tasks.get(taskId);
      if (!task) {
        sendJson(res, 404, { error: "Task not found" });
        return;
      }
      await handleTaskAction(task, action);
      sendJson(res, 200, publicTask(task));
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/api/organize") {
      runOrganizer();
      sendJson(res, 202, { ok: true });
      return;
    }

    serveStatic(reqUrl.pathname, res);
  } catch (error) {
    sendJson(res, 500, { error: error.message || String(error) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Local Download Manager running at http://${HOST}:${PORT}`);
  console.log(`Downloads: ${DOWNLOAD_DIR}`);
});

function createTask(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new Error("URL is required");
  }

  const parsed = new URL(rawUrl);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only HTTP and HTTPS URLs are supported");
  }

  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const fallbackName = sanitizeFileName(path.basename(decodeURIComponent(parsed.pathname)) || `download-${id}`);
  const task = {
    id,
    url: parsed.toString(),
    fileName: fallbackName,
    status: "queued",
    receivedBytes: 0,
    totalBytes: null,
    speedBytesPerSec: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    error: null,
    path: null,
    tempPath: null,
    supportsResume: null,
  };

  tasks.set(id, task);
  return task;
}

async function handleTaskAction(task, action) {
  if (action === "pause") {
    pauseTask(task);
  } else if (action === "resume" || action === "retry") {
    task.error = null;
    startTask(task.id);
  } else if (action === "cancel") {
    pauseTask(task);
    task.status = "canceled";
    task.updatedAt = new Date().toISOString();
    saveTasks();
  }
}

function startTask(taskId) {
  const task = tasks.get(taskId);
  if (!task || task.status === "downloading") return;

  task.status = "downloading";
  task.updatedAt = new Date().toISOString();
  task.error = null;
  saveTasks();

  const existingBytes = task.tempPath && fs.existsSync(task.tempPath) ? fs.statSync(task.tempPath).size : 0;
  task.receivedBytes = existingBytes;

  const requestOptions = new URL(task.url);
  const headers = {};
  if (existingBytes > 0) {
    headers.Range = `bytes=${existingBytes}-`;
  }

  const client = requestOptions.protocol === "https:" ? https : http;
  const req = client.get(task.url, { headers }, (response) => {
    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      task.url = new URL(response.headers.location, task.url).toString();
      response.resume();
      cleanupRuntime(task);
      task.status = "queued";
      startTask(task.id);
      return;
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      failTask(task, `HTTP ${response.statusCode}`);
      response.resume();
      return;
    }

    const resumeAccepted = existingBytes > 0 && response.statusCode === 206;
    if (existingBytes > 0 && !resumeAccepted) {
      task.receivedBytes = 0;
    }

    task.supportsResume = response.headers["accept-ranges"] === "bytes" || response.statusCode === 206;

    const responseFileName = getFileNameFromHeaders(response.headers) || task.fileName;
    task.fileName = sanitizeFileName(responseFileName);
    task.path = uniquePath(DOWNLOAD_DIR, task.fileName);
    task.tempPath = task.tempPath || `${task.path}.part`;

    const contentLength = Number(response.headers["content-length"]);
    task.totalBytes = Number.isFinite(contentLength)
      ? contentLength + (resumeAccepted ? existingBytes : 0)
      : task.totalBytes;

    const writeStream = fs.createWriteStream(task.tempPath, { flags: resumeAccepted ? "a" : "w" });
    let lastBytes = task.receivedBytes;
    let lastTick = Date.now();

    task.request = req;
    task.writeStream = writeStream;

    response.on("data", (chunk) => {
      task.receivedBytes += chunk.length;
      const now = Date.now();
      if (now - lastTick >= 1000) {
        task.speedBytesPerSec = Math.round(((task.receivedBytes - lastBytes) * 1000) / (now - lastTick));
        lastBytes = task.receivedBytes;
        lastTick = now;
        task.updatedAt = new Date().toISOString();
        saveTasks();
      }
    });

    response.pipe(writeStream);

    writeStream.on("finish", () => {
      if (task.status !== "downloading") return;
      writeStream.close(() => {
        const finalPath = uniquePath(DOWNLOAD_DIR, task.fileName);
        fs.renameSync(task.tempPath, finalPath);
        task.path = finalPath;
        task.tempPath = null;
        task.status = "complete";
        task.speedBytesPerSec = 0;
        task.updatedAt = new Date().toISOString();
        cleanupRuntime(task);
        saveTasks();
        runOrganizer();
      });
    });

    writeStream.on("error", (error) => failTask(task, error.message));
  });

  req.on("error", (error) => {
    if (task.status === "paused" || task.status === "canceled") return;
    failTask(task, error.message);
  });

  task.request = req;
}

function pauseTask(task) {
  if (task.request) task.request.destroy();
  if (task.writeStream) task.writeStream.destroy();
  if (task.status === "downloading") {
    task.status = "paused";
  }
  task.speedBytesPerSec = 0;
  task.updatedAt = new Date().toISOString();
  cleanupRuntime(task);
  saveTasks();
}

function failTask(task, message) {
  task.status = "failed";
  task.error = message;
  task.speedBytesPerSec = 0;
  task.updatedAt = new Date().toISOString();
  cleanupRuntime(task);
  saveTasks();
}

function cleanupRuntime(task) {
  delete task.request;
  delete task.writeStream;
}

function getFileNameFromHeaders(headers) {
  const disposition = headers["content-disposition"];
  if (!disposition) return null;

  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match) return decodeURIComponent(utf8Match[1].trim());

  const quotedMatch = disposition.match(/filename="([^"]+)"/i);
  if (quotedMatch) return quotedMatch[1].trim();

  const plainMatch = disposition.match(/filename=([^;]+)/i);
  return plainMatch ? plainMatch[1].trim() : null;
}

function sanitizeFileName(fileName) {
  const cleaned = String(fileName || "download")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "download";
}

function uniquePath(directory, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let candidate = path.join(directory, fileName);
  let index = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${base} (${index})${ext}`);
    index += 1;
  }
  return candidate;
}

function publicTask(task) {
  const { request, writeStream, ...safeTask } = task;
  return safeTask;
}

function runOrganizer() {
  if (!fs.existsSync(ORGANIZER_SCRIPT)) return;
  childProcess.spawn("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    ORGANIZER_SCRIPT,
  ], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  }).unref();
}

function saveTasks() {
  const serialized = JSON.stringify(Array.from(tasks.values()).map(publicTask), null, 2);
  fs.writeFileSync(TASKS_FILE, serialized);
}

function loadTasks() {
  if (!fs.existsSync(TASKS_FILE)) return;
  try {
    const savedTasks = JSON.parse(fs.readFileSync(TASKS_FILE, "utf8"));
    for (const task of savedTasks) {
      if (task.status === "downloading" || task.status === "queued") {
        task.status = "paused";
        task.speedBytesPerSec = 0;
      }
      tasks.set(task.id, task);
    }
  } catch (error) {
    console.warn(`Could not load tasks: ${error.message}`);
  }
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy();
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(urlPath, res) {
  const normalized = urlPath === "/" ? "/index.html" : urlPath;
  const safePath = path.normalize(decodeURIComponent(normalized)).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
  };
  res.writeHead(200, { "Content-Type": contentTypes[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}
