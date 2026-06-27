param(
    [string]$Root = "F:\Downloads",
    [int]$MinimumAgeMinutes = 5
)

$ErrorActionPreference = "Stop"

$categories = [ordered]@{
    "Installers" = @(".exe", ".msi", ".msix", ".msixbundle", ".appx", ".appxbundle")
    "Archives"   = @(".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".iso")
    "Images"     = @(".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".svg", ".ico")
    "Videos"     = @(".mp4", ".mkv", ".mov", ".avi", ".wmv", ".webm", ".m4v")
    "Audio"      = @(".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg")
    "Documents"  = @(".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".rtf", ".md", ".csv")
    "Config"     = @(".ovpn", ".conf", ".cfg", ".ini", ".json", ".yaml", ".yml", ".toml", ".xml")
    "Torrents"   = @(".torrent", ".magnet")
}

$inProgressExtensions = @(
    ".crdownload",
    ".part",
    ".partial",
    ".tmp",
    ".download",
    ".opdownload"
)

function Get-UniqueDestination {
    param(
        [Parameter(Mandatory = $true)][string]$Directory,
        [Parameter(Mandatory = $true)][string]$FileName
    )

    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($FileName)
    $extension = [System.IO.Path]::GetExtension($FileName)
    $candidate = Join-Path -Path $Directory -ChildPath $FileName
    $index = 1

    while (Test-Path -LiteralPath $candidate) {
        $candidateName = "{0} ({1}){2}" -f $baseName, $index, $extension
        $candidate = Join-Path -Path $Directory -ChildPath $candidateName
        $index++
    }

    return $candidate
}

function Get-UniqueFolderDestination {
    param(
        [Parameter(Mandatory = $true)][string]$Directory,
        [Parameter(Mandatory = $true)][string]$FolderName
    )

    $candidate = Join-Path -Path $Directory -ChildPath $FolderName
    $index = 1

    while (Test-Path -LiteralPath $candidate) {
        $candidateName = "{0} ({1})" -f $FolderName, $index
        $candidate = Join-Path -Path $Directory -ChildPath $candidateName
        $index++
    }

    return $candidate
}

function Get-CategoryForExtension {
    param([string]$Extension)

    foreach ($category in $categories.Keys) {
        if ($categories[$category] -contains $Extension.ToLowerInvariant()) {
            return $category
        }
    }

    return "Other"
}

if (-not (Test-Path -LiteralPath $Root)) {
    New-Item -Path $Root -ItemType Directory -Force | Out-Null
}

$automationDir = Join-Path -Path $Root -ChildPath "_Automation"
$logDir = Join-Path -Path $automationDir -ChildPath "Logs"
New-Item -Path $automationDir -ItemType Directory -Force | Out-Null
New-Item -Path $logDir -ItemType Directory -Force | Out-Null

foreach ($category in $categories.Keys + @("Other")) {
    New-Item -Path (Join-Path -Path $Root -ChildPath $category) -ItemType Directory -Force | Out-Null
}

$logPath = Join-Path -Path $logDir -ChildPath ("organizer-{0}.log" -f (Get-Date -Format "yyyy-MM"))
$cutoff = (Get-Date).AddMinutes(-1 * $MinimumAgeMinutes)
$movedCount = 0
$otherDir = Join-Path -Path $Root -ChildPath "Other"
$protectedRootFolders = @("_Automation", "Extracted", "Other") + $categories.Keys

$scanFolders = @($Root)
$scanFolders += $categories.Keys | ForEach-Object { Join-Path -Path $Root -ChildPath $_ }
$scanFolders += Join-Path -Path $Root -ChildPath "Other"

foreach ($scanFolder in $scanFolders) {
    if (-not (Test-Path -LiteralPath $scanFolder)) {
        continue
    }

    $files = Get-ChildItem -LiteralPath $scanFolder -Force -File -ErrorAction SilentlyContinue

    foreach ($file in $files) {
        if ($file.LastWriteTime -gt $cutoff) {
            continue
        }

        if ($inProgressExtensions -contains $file.Extension.ToLowerInvariant()) {
            continue
        }

        $category = Get-CategoryForExtension -Extension $file.Extension
        $destinationDir = Join-Path -Path $Root -ChildPath $category

        if ($file.DirectoryName.TrimEnd('\') -ieq $destinationDir.TrimEnd('\')) {
            continue
        }

        $destinationPath = Get-UniqueDestination -Directory $destinationDir -FileName $file.Name

        try {
            Move-Item -LiteralPath $file.FullName -Destination $destinationPath
            $movedCount++
            Add-Content -Path $logPath -Value ("{0}`tMoved`t{1}`t{2}" -f (Get-Date -Format "s"), $file.FullName, $destinationPath)
        }
        catch {
            Add-Content -Path $logPath -Value ("{0}`tFailed`t{1}`t{2}" -f (Get-Date -Format "s"), $file.FullName, $_.Exception.Message)
        }
    }

    if ($scanFolder.TrimEnd('\') -ieq $otherDir.TrimEnd('\')) {
        continue
    }

    $folders = Get-ChildItem -LiteralPath $scanFolder -Force -Directory -ErrorAction SilentlyContinue

    foreach ($folder in $folders) {
        if ($folder.LastWriteTime -gt $cutoff) {
            continue
        }

        if (($scanFolder.TrimEnd('\') -ieq $Root.TrimEnd('\')) -and ($protectedRootFolders -contains $folder.Name)) {
            continue
        }

        $destinationPath = Get-UniqueFolderDestination -Directory $otherDir -FolderName $folder.Name

        try {
            Move-Item -LiteralPath $folder.FullName -Destination $destinationPath
            $movedCount++
            Add-Content -Path $logPath -Value ("{0}`tMovedFolder`t{1}`t{2}" -f (Get-Date -Format "s"), $folder.FullName, $destinationPath)
        }
        catch {
            Add-Content -Path $logPath -Value ("{0}`tFailedFolder`t{1}`t{2}" -f (Get-Date -Format "s"), $folder.FullName, $_.Exception.Message)
        }
    }
}

if ($movedCount -gt 0) {
    Add-Content -Path $logPath -Value ("{0}`tSummary`tMoved {1} file(s)" -f (Get-Date -Format "s"), $movedCount)
}
