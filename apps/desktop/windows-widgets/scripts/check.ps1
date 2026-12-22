# 登録と呼び出しを確かめる (CI 用。証明書を信頼に足すので、手元の PC では動かさない)。
#   pwsh check.ps1 -Build <build.ps1 の書き出し先> -Setup <Orbit の NSIS のインストーラー>
param(
  [Parameter(Mandatory = $true)][string]$Build,
  [Parameter(Mandatory = $true)][string]$Setup
)
$ErrorActionPreference = "Stop"
if (-not $env:CI) { throw "CI でだけ動かします" }
$installDir = Join-Path $env:LOCALAPPDATA "Orbit"
# パッケージの ID で動くので、AppData への書き込みはパッケージの置き場へ移される。
$providerLog = "$env:LOCALAPPDATA\Packages\LunaProject.OrbitWidgets_abrswg727xaf6\LocalCache\Local\Orbit Widgets Prototype\provider.log"
$name = "LunaProject.OrbitWidgets"
$failures = @()
function Check([bool]$ok, [string]$what) {
  if ($ok) { Write-Host "OK: $what" } else { Write-Host "NG: $what"; $script:failures += $what }
}
function Show-Log {
  if (Test-Path $providerLog) { Get-Content $providerLog | ForEach-Object { Write-Host "  log: $_" }; Remove-Item $providerLog }
  else { Write-Host "  log: 無し" }
}
function Probe([string]$label) {
  # 橋渡しの登録が要るので、ウィジェット ボードの代わりのプログラムも、パッケージの ID で動かす。
  $result = Join-Path $env:RUNNER_TEMP "probe-$label.txt"
  Invoke-CommandInDesktopPackage -PackageFamilyName (Get-AppxPackage $name).PackageFamilyName -AppId OrbitWidgets `
    -Command "$installDir\orbit-widgets-probe.exe" -Args "`"$result`""
  for ($i = 0; $i -lt 20 -and -not ((Test-Path $result) -and (Get-Content $result -Raw) -match "END"); $i++) { Start-Sleep 1 }
  $output = if (Test-Path $result) { Get-Content $result -Raw } else { "NG: 結果が無い" }
  Write-Host $output
  Check ($output -notmatch "NG") "${label}: ウィジェットの配り手を呼べた"
  Check ($output -match $name) "${label}: 配り手の一覧にある"
  Start-Sleep -Seconds 2
  Check (-not (Get-Process orbit-widgets -ErrorAction SilentlyContinue)) "${label}: 使われなくなったら終わる"
  Get-CimInstance Win32_Process -Filter "Name='orbit-widgets.exe'" | ForEach-Object { Write-Host "  動いている: $($_.CommandLine)"; Stop-Process -Id $_.ProcessId -Force }
  Show-Log
}
function Register([scriptblock]$command) {
  try { & $command; return $true } catch { Write-Host "  $($_.Exception.Message)"; return $false }
}

Write-Host "== この PC"
Get-ComputerInfo OsName, OsVersion | Format-List | Out-String | Write-Host
Get-AppxPackage | Where-Object { $_.Name -match "Widget|WebExperience|WindowsAppRuntime" } | ForEach-Object { Write-Host "  $($_.PackageFullName)" }
Write-Host "  開発者モード: $((Get-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock -ErrorAction SilentlyContinue).AllowDevelopmentWithoutDevLicense)"

Write-Host "== ウィジェットの土台 (Microsoft の Widgets Platform Runtime) を入れる"
$winget = (Get-Command winget -ErrorAction SilentlyContinue).Source
if (-not $winget) {
  # Windows 11 の環境では PATH に無いので、本体を探す (無ければ入れる)。
  if (-not (Get-AppxPackage Microsoft.DesktopAppInstaller)) {
    Install-Module Microsoft.WinGet.Client -Force -Scope CurrentUser
    Repair-WinGetPackageManager -Latest
  }
  $winget = Join-Path (Get-AppxPackage Microsoft.DesktopAppInstaller).InstallLocation "winget.exe"
  Write-Host "  winget: $winget"
}
& $winget install --id 9N3RK8ZV2ZR8 --source msstore --accept-package-agreements --accept-source-agreements --disable-interactivity 2>&1 |
  Where-Object { $_ -match "install|error|0x" } | ForEach-Object { Write-Host "  $_" }
Get-AppxPackage *WidgetsPlatformRuntime* | ForEach-Object {
  Write-Host "  $($_.PackageFullName)"
  ([xml](Get-Content "$($_.InstallLocation)\AppxManifest.xml" -Raw)).Package.Extensions.InnerXml -replace "><", ">`n<" -split "`n" |
    Where-Object { $_ -match "<(Path|ProxyStub|InProcessServer|Extension)" } | ForEach-Object { Write-Host "    $_" }
  Get-ChildItem $_.InstallLocation -Recurse -Filter *.winmd | ForEach-Object { Write-Host "    $($_.FullName)" }
}

Write-Host "== 今のインストーラー (NSIS) で Orbit を入れ、その場所に登録する"
Start-Process $Setup -ArgumentList "/S" -Wait
Check (Test-Path "$installDir\orbit-desktop.exe") "Orbit が入った"
Copy-Item "$Build/orbit-widgets.exe", "$Build/orbit-widgets-probe.exe", "$Build/Microsoft.Windows.Widgets.dll", "$Build/Microsoft.Windows.Widgets.winmd", "$Build/orbit-widgets.msix" $installDir

Write-Host "== 1. 証明書を信頼していないとき"
Check (-not (Register { Add-AppxPackage -Path "$installDir\orbit-widgets.msix" -ExternalLocation $installDir })) "登録は断られる"

Write-Host "== 2. 証明書を信頼したとき"
Import-Certificate "$Build/orbit-widgets.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
Check (Register { Add-AppxPackage -Path "$installDir\orbit-widgets.msix" -ExternalLocation $installDir }) "登録できる"
Get-AppxPackage $name | Format-List PackageFullName, InstallLocation, SignatureKind, Status | Out-String | Write-Host
Probe "署名あり"
Get-AppxPackage $name | Remove-AppxPackage
Check (-not (Get-AppxPackage $name)) "登録を外せる"
Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Subject -EQ "CN=Luna Project Orbit Prototype" | Remove-Item

Write-Host "== 3. 署名なし + 開発者モード"
$key = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock"
New-Item -Force $key | Out-Null
Set-ItemProperty $key AllowDevelopmentWithoutDevLicense 1 -Type DWord
if (Register { Add-AppxPackage -Register "$Build/package/AppxManifest.xml" -ExternalLocation $installDir }) {
  Check $true "開発者モードなら、証明書なしで登録できる"
  Probe "開発者モード"
  Get-AppxPackage $name | Remove-AppxPackage
} else { Write-Host "情報: 開発者モードでも登録できない" }

if ($failures.Count -gt 0) { Write-Host "NG が $($failures.Count) 件"; exit 1 }
