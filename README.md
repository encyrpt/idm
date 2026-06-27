# IDM Auto Sorter / Internet Download Manager UI

IDM Auto Sorter is a Chrome/Chromium extension that watches normal browser downloads, sorts future files into category folders, and shows a dark Internet Download Manager-style dashboard for history, categories, activity, settings, and diagnostics.

The extension uses the browser Downloads API. It does not need a native desktop service for sorting, tracking, opening, or deleting tracked downloads.

## Features

- Automatically categorizes browser downloads by extension, domain, and URL keyword rules.
- Saves future downloads into safe relative category folders inside the browser Downloads directory.
- Provides a dark dashboard with downloads, stats, filters, category badges, status badges, activity timeline, settings, and diagnostics.
- Tracks download metadata in local extension storage.
- Refreshes stored history by re-querying real browser download status.
- Supports category rules and editable category folder names.
- Exports history and diagnostics as JSON.
- Opens tracked completed files through the browser downloads API.
- Deletes tracked physical files through `chrome.downloads.removeFile(downloadId)`.

## Browser Permissions

The extension requires:

- `downloads`: observe downloads, suggest category folder filenames, query download status, and remove tracked files from disk.
- `downloads.open`: open completed tracked downloads from the dashboard.
- `storage`: store download history, settings, category rules, category folder names, and activity events locally.

## Local Install

1. Open Chrome or Edge.
2. Go to `chrome://extensions` or `edge://extensions`.
3. Enable Developer mode.
4. Click Load unpacked.
5. Select `download-manager/extension`.
6. If it was already loaded, click Reload on the extension card.

## Build

There is currently no build step for the browser extension. It is a plain Manifest V3 extension made from HTML, CSS, and JavaScript.

If a build step is added later, document it in `docs/SETUP.md` and keep generated output out of git.

## Export And Import Data

The dashboard supports exporting download history and diagnostics as JSON.

There is no dedicated import UI yet. To restore data manually, use Chrome extension storage developer tools carefully and preserve the same storage keys listed in `docs/DEVELOPMENT.md`.

## File Deletion

Row Delete deletes the real downloaded file only when the history entry has a browser `downloadId` originally tracked by the Downloads API.

The delete flow:

1. Asks for confirmation.
2. Calls `chrome.downloads.removeFile(downloadId)`.
3. Removes the item from this app's stored history after successful deletion.
4. If the file is already missing, removes only the history entry and shows a warning.

Clear only clears this app's stored history. It does not delete physical files.

The extension never deletes arbitrary paths, never accepts a manually typed filesystem path for deletion, and never guesses files by filename.

## Folder And Category Sorting

Future downloads are sorted through `chrome.downloads.onDeterminingFilename`.

The extension suggests safe relative filenames such as:

- `Installers/FACEITInstaller_64.exe`
- `Archives/project_assets.rar`
- `Images/wallpaper.jpg`
- `Operating Systems/ubuntu.iso`

Chrome creates the category folder when saving the file if it does not already exist. The extension does not create empty folders directly and does not use absolute paths.

Category folder names are sanitized and cannot contain path traversal, drive letters, slashes, or `..`.

## Safety Notes

- Row Delete deletes the physical file using the browser downloads API.
- Clear only clears app history.
- Folder sorting only affects future downloads.
- Existing files are not moved by category changes.
- The extension never deletes arbitrary paths.

## Documentation

- Setup: `docs/SETUP.md`
- Development: `docs/DEVELOPMENT.md`
- Changes: `CHANGELOG.md`
