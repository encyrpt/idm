# Development

## Project Structure

```text
download-manager/
  extension/
    manifest.json
    background.js
    history.html
    history.css
    history.js
    popup.html
    popup.css
  server.js
  Start-DownloadManager.cmd
docs/
  SETUP.md
  DEVELOPMENT.md
README.md
CHANGELOG.md
LICENSE
```

## Main Files

- `download-manager/extension/manifest.json`: Manifest V3 extension metadata and permissions.
- `download-manager/extension/background.js`: service worker for download interception, status sync, history storage, deletion, settings, rules, folder targets, and events.
- `download-manager/extension/history.html`: dashboard shell.
- `download-manager/extension/history.css`: dark dashboard styling and responsive layout.
- `download-manager/extension/history.js`: dashboard UI controller for downloads, categories, activity, settings, and about pages.
- `download-manager/extension/popup.html`: extension popup entry.

## Storage Keys

The service worker uses `chrome.storage.local` with these keys:

- `downloadHistory`: tracked download records.
- `downloadEvents`: activity timeline events.
- `categoryRules`: custom and default category rules.
- `categoryFolders`: editable category-to-folder-name map.
- `idmSettings`: dashboard, sync, delete, retention, and folder-sorting settings.

Fields are additive where possible so older stored history can still render.

## Download Status Sync Flow

1. The dashboard requests `sync-history`.
2. The service worker loads `downloadHistory`.
3. For each entry with a browser `downloadId`, it calls `chrome.downloads.search({ id })`.
4. It updates state fields such as `state`, `exists`, `paused`, `error`, `bytesReceived`, `totalBytes`, `fileSize`, `endTime`, `filename`, and `mime`.
5. Chrome states are mapped to UI statuses:

```text
complete + exists !== false -> Completed
interrupted -> Failed
in_progress -> In Progress
exists === false -> Missing
```

6. Updated history is saved back to `chrome.storage.local`.
7. The dashboard recalculates stats and re-renders.

The service worker also listens to `chrome.downloads.onChanged` for live updates, but manual Refresh still performs a full search because progress fields may not reliably trigger change events.

## Category Rule Flow

1. Rules are loaded from `categoryRules`, falling back to built-in defaults.
2. When a download starts, rules are checked before extension defaults.
3. Supported rule types:

```text
extension
domain
keyword
```

4. If no rule matches, the extension falls back to built-in extension categories.
5. The Categories page can add/edit custom rules and delete custom rules.
6. Re-categorize updates stored history categories only. It does not move files.

## Folder Sorting Flow

1. `chrome.downloads.onDeterminingFilename` receives the browser download item.
2. The service worker determines a category from rules/defaults.
3. Settings decide whether folder sorting is enabled.
4. The category folder name is read from `categoryFolders`.
5. The folder and filename are sanitized.
6. If safe, the extension calls:

```js
suggest({ filename: "CategoryFolder/original_filename.ext", conflictAction: "uniquify" });
```

7. Chrome saves the file under the browser Downloads directory and creates the folder if needed.

Safety rules:

- Suggested paths are relative only.
- Absolute paths are not used.
- `../`, slashes in folder names, drive letters, and path traversal are rejected.
- If sorting is disabled, the extension suggests only the safe original filename.
- Existing downloaded files are not moved.

## Delete File Flow

1. User clicks Delete on a row.
2. UI confirms: delete from history and remove file from device.
3. The service worker looks up the stored row by `downloadId`.
4. It checks the browser download item with `chrome.downloads.search`.
5. If the file exists and is complete, it calls:

```js
chrome.downloads.removeFile(downloadId)
```

6. After successful physical deletion, it removes the stored history row.
7. If the file is already missing, only the history row is removed and a warning is shown.
8. If the entry has no browser `downloadId`, the extension does not guess a path.

Clear is intentionally different: it clears app history only and does not delete physical files.
