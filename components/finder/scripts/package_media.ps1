$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot
$ffprobeCommand = Get-Command ffprobe -ErrorAction Stop
$buildRoot = Split-Path (Split-Path $ffprobeCommand.Source)
$destination = Join-Path $projectRoot 'media-tools'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
foreach ($relative in @('bin/ffmpeg.exe', 'bin/ffprobe.exe', 'LICENSE', 'README.txt')) {
    $source = Join-Path $buildRoot $relative
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing media distribution file: $source" }
    Copy-Item -LiteralPath $source -Destination $destination
}
Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $destination 'ffmpeg.exe'), (Join-Path $destination 'ffprobe.exe')
