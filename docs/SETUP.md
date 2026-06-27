# Setup

## Clone The Repo

```powershell
git clone <repo-url>
cd i-want-to-use-my-disk
```

The browser extension lives in:

```text
download-manager/extension
```

## Install Dependencies

The extension has no npm dependencies and no package install step.

The optional local manager in `download-manager/server.js` uses built-in Node.js modules. Run it only if you want the separate local web manager.

## Build Command

There is no build command today. The extension runs directly from source as an unpacked Manifest V3 extension.

## Load The Unpacked Extension

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable Developer mode.
3. Click Load unpacked.
4. Select:

```text
download-manager/extension
```

5. Open the extension dashboard through the extension options page.
6. If you edit files, click Reload on the extension card.

## Test Downloads

1. Make sure your browser download location points to the disk/folder you want, such as `F:\Downloads`.
2. Download test files with different extensions:

```text
example.exe
archive.zip
image.jpg
ubuntu.iso
notes.pdf
```

3. Check that future downloads are saved under category folders such as:

```text
Downloads/Installers/
Downloads/Archives/
Downloads/Images/
Downloads/Operating Systems/
Downloads/Documents/
```

4. Open the dashboard and click Refresh.
5. Confirm status, category, file state, size, and time are displayed.
6. Test Row Delete on a disposable file only.

## Move To Another Computer

1. Copy or clone the repository.
2. Load `download-manager/extension` as an unpacked extension on the new browser.
3. Set the browser download location on the new machine.
4. Configure Settings and Categories in the dashboard.
5. Export JSON from the old machine if you want an archive of history.

Extension data is stored in that browser profile's local extension storage. Copying the repo does not automatically copy browser extension storage.
