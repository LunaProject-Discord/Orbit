# 登録と呼び出しを確かめる (CI 用。証明書を信頼に足すので、手元の PC では動かさない)。
#   pwsh check.ps1 -Build <build.ps1 の書き出し先> -Setup <Orbit の NSIS のインストーラー>
param(
  [Parameter(Mandatory = $true)][string]$Build,
  [Parameter(Mandatory = $true)][string]$Setup
)
$ErrorActionPreference = "Stop"
if (-not $env:CI) { throw "CI でだけ動かします" }
$installDir = Join-Path $env:LOCALAPPDATA "Orbit\widgets"
$name = "LunaProject.OrbitWidgets"
$failures = @()
function Check([bool]$ok, [string]$what) {
  if ($ok) { Write-Host "OK: $what" } else { Write-Host "NG: $what"; $script:failures += $what }
}
function Check-Work([string]$label) {
  # パッケージの ID で動くので、AppData への書き込みはパッケージの置き場へ移される。
  $own = "$env:LOCALAPPDATA\Packages\$((Get-AppxPackage $name).PackageFamilyName)\LocalCache\Local\Orbit Widgets"
  $log = if (Test-Path "$own\provider.log") { Get-Content "$own\provider.log" } else { "無し" }
  $log | ForEach-Object { Write-Host "  log: $_" }
  Get-Content $requests -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "  要求: $_" }
  $requested = (Get-Content $requests -Raw -ErrorAction SilentlyContinue) ?? ""
  Check ($requested -match "/v1/widgets/mail Bearer check-token") "${label}: メールを取得した"
  Check ($requested -match "/v1/widgets/agenda\?from=[\d-]+&to=[\d-]+&timeZone=\S+ Bearer check-token") "${label}: 予定を取得した"
  Check ((Test-Path "$own\mail.json") -and (Test-Path "$own\agenda.json")) "${label}: 内容を控えた"
  # 土台をストアから入れられない環境では、更新までは確かめられない。
  if (Get-AppxPackage *WidgetsPlatformRuntime*) {
    Check (($log -match "Mail を更新した") -and ($log -match "Agenda を更新した")) "${label}: ウィジェットを更新した"
  }
  Remove-Item $requests -ErrorAction SilentlyContinue
}
function Invoke-Probe([string]$label, [string]$arguments) {
  # 橋渡しの登録が要るので、ウィジェット ボードの代わりのプログラムも、パッケージの ID で動かす。
  $result = Join-Path $env:RUNNER_TEMP "probe-$label.txt"
  Invoke-CommandInDesktopPackage -PackageFamilyName (Get-AppxPackage $name).PackageFamilyName -AppId OrbitWidgets `
    -Command "$installDir\orbit-widgets-probe.exe" -Args "`"$result`" $arguments"
  for ($i = 0; $i -lt 20 -and -not ((Test-Path $result) -and (Get-Content $result -Raw) -cmatch "(?m)^END"); $i++) { Start-Sleep 1 }
  $output = if (Test-Path $result) { Get-Content $result -Raw } else { "NG: 結果が無い" }
  Write-Host $output
  return $output
}
function Probe([string]$label) {
  $output = Invoke-Probe "$label-login" "login http://localhost:$port check-token"
  Check ($output -cnotmatch "NG:") "${label}: ログインを渡せた"
  $output = Invoke-Probe $label ""
  Check ($output -cnotmatch "NG:") "${label}: ウィジェットの配り手を呼べた"
  Check ($output -match $name) "${label}: 配り手の一覧にある"
  Start-Sleep -Seconds 2
  Check (-not (Get-Process orbit-widgets -ErrorAction SilentlyContinue)) "${label}: 使われなくなったら終わる"
  Get-CimInstance Win32_Process -Filter "Name='orbit-widgets.exe'" | ForEach-Object { Write-Host "  動いている: $($_.CommandLine)"; Stop-Process -Id $_.ProcessId -Force }
  Check-Work $label
}
function Register([scriptblock]$command) {
  try { & $command; return $true } catch { Write-Host "  $($_.Exception.Message)"; return $false }
}

$port = 38917
$requests = Join-Path $env:RUNNER_TEMP "requests.log"
$server = Start-Process node -ArgumentList "`"$PSScriptRoot\mock-server.mjs`"", $port, "`"$requests`"" -PassThru -NoNewWindow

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
Check (Test-Path "$installDir\..\orbit-desktop.exe") "Orbit が入った"
Remove-Item -Recurse -Force $installDir -ErrorAction SilentlyContinue
Copy-Item -Recurse "$Build/widgets" $installDir
Copy-Item "$Build/orbit-widgets-probe.exe" $installDir

Write-Host "== 1. 証明書を信頼していないとき"
Check (-not (Register { Add-AppxPackage -Path "$installDir\orbit-widgets.msix" -ExternalLocation $installDir })) "登録は断られる"

Write-Host "== 2. 証明書を信頼したとき"
Import-Certificate "$Build/orbit-widgets.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
Check (Register { Add-AppxPackage -Path "$installDir\orbit-widgets.msix" -ExternalLocation $installDir }) "登録できる"
Get-AppxPackage $name | Format-List PackageFullName, InstallLocation, SignatureKind, Status | Out-String | Write-Host
Probe "署名あり"
Get-AppxPackage $name | Remove-AppxPackage
Check (-not (Get-AppxPackage $name)) "登録を外せる"
Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Subject -EQ "CN=Orbit widgets check" | Remove-Item

Write-Host "== 3. 署名なし + 開発者モード"
$key = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock"
New-Item -Force $key | Out-Null
Set-ItemProperty $key AllowDevelopmentWithoutDevLicense 1 -Type DWord
if (Register { Add-AppxPackage -Register "$installDir/package/AppxManifest.xml" -ExternalLocation $installDir }) {
  Check $true "開発者モードなら、証明書なしで登録できる"
  Probe "開発者モード"
  Get-AppxPackage $name | Remove-AppxPackage
} else { Write-Host "情報: 開発者モードでも登録できない" }

Stop-Process -Id $server.Id
if ($failures.Count -gt 0) { Write-Host "NG が $($failures.Count) 件"; exit 1 }
# 途中のコマンド (winget など) の終了コードを引き継がない。
exit 0
