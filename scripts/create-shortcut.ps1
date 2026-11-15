# MultiMap Desktop — création d'un raccourci sur le Bureau (F10)
# Lance l'application sans passer par « npm start ». À exécuter via : npm run shortcut
# Option : -Cpu pour un raccourci qui lance l'app SANS accélération matérielle (secours si le GPU pose problème).

param([switch]$Cpu)

$ErrorActionPreference = 'Stop'

$projectDir = Split-Path -Parent $PSScriptRoot
$electronExe = Join-Path $projectDir 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electronExe)) {
    Write-Error "Electron introuvable ($electronExe). Lancez d'abord : npm install"
}

# Icône Windows (.ico) générée à partir de src\icon.png, si elle n'existe pas encore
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
$shortcut.Description = 'MultiMap Desktop — cartes synchronisées'
if (Test-Path $icoPath) { $shortcut.IconLocation = $icoPath }
$shortcut.Save()

Write-Host "Raccourci créé : $shortcutPath"
