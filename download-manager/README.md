# Local Download Tools

Small from-scratch download tools for Windows.

## Browser Auto Sorter

The extension sorts normal browser downloads at download time. You click the usual download button on any site, and the browser saves into a category subfolder such as:

- `Images`
- `Archives`
- `Installers`
- `Videos`
- `Audio`
- `Documents`
- `Config`
- `Torrents`
- `Other`

It uses your browser's configured Downloads location. Since Windows/your browser should point downloads at `F:\Downloads`, the final paths look like:

```text
F:\Downloads\Images\photo.jpg
F:\Downloads\Archives\file.zip
F:\Downloads\Installers\setup.exe
```

## Install The Extension

In Chrome or Edge:

1. Open `chrome://extensions` or `edge://extensions`
2. Enable Developer mode
3. Choose "Load unpacked"
4. Select this folder:

```text
download-manager\extension
```

If the extension was already loaded before this change, click its reload button on the Extensions page.

## Optional Local Manager

There is also an experimental local web download manager.

Double-click:

```text
Start-DownloadManager.cmd
```

Then open:

```text
http://127.0.0.1:8765
```

## Notes

The extension does not need the local manager to be running. It works directly with normal browser downloads.
