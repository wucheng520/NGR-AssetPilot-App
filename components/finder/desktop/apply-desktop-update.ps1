param([string]$Target,[string]$PackageRoot,[switch]$RestartDesktop,[switch]$NoStart)
$ErrorActionPreference='Stop'
$taskRoot=(Resolve-Path -LiteralPath $Target).Path
if(-not(Test-Path -LiteralPath (Join-Path $taskRoot '快速找界面.exe'))){throw '请选择纯桌面版程序目录'}
$taskManifest=Get-Content -LiteralPath (Join-Path $PackageRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if($taskManifest.flavor -ne 'desktop-rtx' -or $taskManifest.version -notmatch '^\d+\.\d+\.\d+$'){throw '此更新包不适用于纯桌面 RTX 版'}
$taskPayload=(Resolve-Path -LiteralPath (Join-Path $PackageRoot 'payload')).Path
$taskFiles=@()
foreach($taskItem in $taskManifest.files){
  $taskRelative=$taskItem.path.Replace('/',[IO.Path]::DirectorySeparatorChar)
  if([IO.Path]::IsPathRooted($taskRelative) -or $taskRelative.Split([IO.Path]::DirectorySeparatorChar) -contains '..'){throw '更新路径无效'}
  if($taskRelative -notmatch '^(resources[\\/]|locales[\\/]|[^\\/]+\.(exe|dll|pak|bin|dat|json|txt))'){throw '更新包包含非程序文件'}
  $taskSource=[IO.Path]::GetFullPath((Join-Path $taskPayload $taskRelative));$taskDestination=[IO.Path]::GetFullPath((Join-Path $taskRoot $taskRelative))
  if(-not $taskDestination.StartsWith($taskRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw '更新目标越界'}
  if(-not $taskSource.StartsWith($taskPayload+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw '更新来源越界'}
  if((Get-FileHash -LiteralPath $taskSource -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskItem.sha256){throw "校验失败：$taskRelative"}
  $taskFiles+=@{relative=$taskRelative;source=$taskSource;destination=$taskDestination}
}
$taskBackup=Join-Path $taskRoot ('升级备份/'+$taskManifest.version+'-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskBackup | Out-Null
$taskApplied=@()
try{
  foreach($taskFile in $taskFiles){
    $taskPrevious=Join-Path $taskBackup $taskFile.relative
    if(Test-Path -LiteralPath $taskFile.destination){New-Item -ItemType Directory -Path (Split-Path $taskPrevious) -Force | Out-Null;Copy-Item -LiteralPath $taskFile.destination -Destination $taskPrevious}
    New-Item -ItemType Directory -Path (Split-Path $taskFile.destination) -Force | Out-Null
    $taskApplied+=$taskFile
    Copy-Item -LiteralPath $taskFile.source -Destination $taskFile.destination -Force
  }
}catch{
  foreach($taskFile in $taskApplied){$taskPrevious=Join-Path $taskBackup $taskFile.relative;if(Test-Path -LiteralPath $taskPrevious){Copy-Item -LiteralPath $taskPrevious -Destination $taskFile.destination -Force}}
  throw "更新未完成，已恢复覆盖过的程序文件：$($_.Exception.Message)"
}
if(-not $NoStart){Start-Process -FilePath (Join-Path $taskRoot '快速找界面.exe') -WorkingDirectory $taskRoot}
