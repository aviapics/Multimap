# MultiMap Desktop: writes the Windows icon (.ico) made from src\icon.png, with the sizes that Windows uses.
# Used by create-shortcut.ps1 and build-zip.js.

param([Parameter(Mandatory)][string]$Destination)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$source = [System.Drawing.Image]::FromFile((Join-Path (Split-Path -Parent $PSScriptRoot) 'src\icon.png'))
$sizes = 256, 64, 48, 32, 16
$images = foreach ($size in $sizes) {
    $bitmap = New-Object System.Drawing.Bitmap $size, $size
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.InterpolationMode = 'HighQualityBicubic'
    $graphics.PixelOffsetMode = 'HighQuality'
    $graphics.DrawImage($source, 0, 0, $size, $size)
    $png = New-Object System.IO.MemoryStream
    $bitmap.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose(); $bitmap.Dispose()
    , $png.ToArray()
}
$source.Dispose()

# ICO format: a 6-byte header, a 16-byte entry per image, then the PNG images
$writer = New-Object System.IO.BinaryWriter ([System.IO.File]::Create($Destination))
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $side = [byte]($sizes[$i] % 256) # 0 means 256
    $writer.Write($side); $writer.Write($side); $writer.Write([uint16]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32)
    $writer.Write([uint32]$images[$i].Length); $writer.Write([uint32]$offset)
    $offset += $images[$i].Length
}
foreach ($image in $images) { $writer.Write([byte[]]$image) }
$writer.Close()
