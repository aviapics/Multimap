# MultiMap Desktop: creates a shortcut on the desktop (F10)
# Starts the app without going through "npm start". Run it with: npm run shortcut
# Option: -Cpu for a shortcut that starts the app WITHOUT hardware acceleration (fallback for GPU problems).

param([switch]$Cpu)

$ErrorActionPreference = 'Stop'

$projectDir = Split-Path -Parent $PSScriptRoot
$electronExe = Join-Path $projectDir 'node_modules\electron\dist\electron.exe'
# npm install does not download electron.exe: without this step it only comes with the first start
$installer = Join-Path $projectDir 'node_modules\electron\install.js'
if (-not (Test-Path $electronExe) -and (Test-Path $installer)) {
    & node $installer
}
if (-not (Test-Path $electronExe)) {
    Write-Error "Electron not found ($electronExe). Run first: npm install"
}

# Windows icon (.ico) generated from src\icon.png, if it does not exist yet
$pngPath = Join-Path $projectDir 'src\icon.png'
$icoPath = Join-Path $projectDir 'src\icon.ico'
if (-not (Test-Path $icoPath) -and (Test-Path $pngPath)) {
    Add-Type -AssemblyName System.Drawing
    $source = [System.Drawing.Image]::FromFile($pngPath)
    $bitmap = New-Object System.Drawing.Bitmap $source, 256, 256
    $icon = [System.Drawing.Icon]::FromHandle($bitmap.GetHicon())
    $stream = [System.IO.File]::Create($icoPath)
    $icon.Save($stream)
    $stream.Close()
    $icon.Dispose(); $bitmap.Dispose(); $source.Dispose()
}

$name = if ($Cpu) { 'MultiMap (CPU)' } else { 'MultiMap' }
$arguments = '"' + $projectDir + '"'
if ($Cpu) { $arguments += ' --mm-no-gpu' }

$desktop = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktop "$name.lnk"

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $electronExe
$shortcut.Arguments = $arguments
$shortcut.WorkingDirectory = $projectDir
$shortcut.Description = 'MultiMap Desktop — synchronized maps'
if (Test-Path $icoPath) { $shortcut.IconLocation = $icoPath }
$shortcut.Save()

Write-Host "Shortcut created: $shortcutPath"
