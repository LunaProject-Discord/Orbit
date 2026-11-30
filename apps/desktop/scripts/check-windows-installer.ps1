# Windows のインストーラー (NSIS) を実際に入れて確かめる (.github/workflows/desktop.yml から呼ぶ)。
#   pwsh apps/desktop/scripts/check-windows-installer.ps1 -Setup <Orbit_x.y.z_x64-setup.exe> -Legacy <Orbit-Mail_0.2.0_x64-setup.exe> -Out <画像の書き出し先>
# 1. 旧名 (Orbit Mail) の版を入れてから、自動更新と同じ引数 (/P /UPDATE) で新しい版を入れ、置き換わったことを確かめる。
# 2. アンインストール (/S) で、ショートカットや登録が消えることを確かめる。
# 3. 何も入っていない状態から、画面を出して入れる (ユーザーがダブルクリックしたとき)。画面を撮っておく。
# 3b. Orbit が動いているところへ入れ直す (画面あり、自動更新の引数)。確認で止まらずに入ること。
# 3c. ほかのプロセスが本体の exe を開いたままでも、止まらないこと。
# 4. アンインストールの確認の画面を撮る。
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [string]$Legacy = "",
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $Out | Out-Null

$uninstallRoot = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall"
$installDir = Join-Path $env:LOCALAPPDATA "Orbit"
$legacyDir = Join-Path $env:LOCALAPPDATA "Orbit Mail"
$programs = [Environment]::GetFolderPath("Programs")
$desktop = [Environment]::GetFolderPath("Desktop")
$shell = New-Object -ComObject WScript.Shell
$failures = @()

function Check([bool]$ok, [string]$what) {
  if ($ok) { Write-Host "OK: $what" } else { Write-Host "NG: $what"; $script:failures += $what }
}

function Stop-Orbit {
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq "orbit-desktop" -or $_.Name -eq "Un" -or $_.Name -like "Un_*" } |
    Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
}

function Run([string]$file, [string[]]$arguments) {
  $process = if ($arguments.Count -gt 0) {
    Start-Process -FilePath $file -ArgumentList $arguments -PassThru
  } else {
    Start-Process -FilePath $file -PassThru
  }
  if (-not $process.WaitForExit(180000)) {
    # 止まった原因が分かるように、出ている窓の題名を書き出してから終わらせる。
    Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne "" } |
      ForEach-Object { Write-Host "  窓: $($_.Name) 「$($_.MainWindowTitle)」" }
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    throw "$file が終わりません"
  }
  return $process.ExitCode
}

# NSIS のアンインストーラーは一時フォルダーへ自分を写して動くので、その終わりを待つ。
function Wait-Uninstaller {
  Start-Sleep -Seconds 1
  for ($i = 0; $i -lt 120; $i++) {
    if (-not (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq "Un" -or $_.Name -like "Un_*" })) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "アンインストーラーが終わりません"
}

# 画面を一定の間隔で撮る (別のプロセスで)。
function Start-Recording([string]$prefix, [int]$seconds) {
  $script = @"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
`$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
`$end = (Get-Date).AddSeconds($seconds)
`$i = 0
while ((Get-Date) -lt `$end) {
  `$bitmap = New-Object System.Drawing.Bitmap `$bounds.Width, `$bounds.Height
  `$graphics = [System.Drawing.Graphics]::FromImage(`$bitmap)
  `$graphics.CopyFromScreen(`$bounds.Location, [System.Drawing.Point]::Empty, `$bounds.Size)
  `$bitmap.Save((Join-Path '$Out' ('$prefix-{0:D3}.png' -f `$i)), [System.Drawing.Imaging.ImageFormat]::Png)
  `$graphics.Dispose(); `$bitmap.Dispose()
  `$i++
  Start-Sleep -Milliseconds 150
}
"@
  return Start-Process -FilePath "powershell" -ArgumentList @("-NoProfile", "-Command", $script) -PassThru -WindowStyle Hidden
}

function Check-Installed([string]$label) {
  $key = Join-Path $uninstallRoot "Orbit"
  Check (Test-Path $key) "${label}: アプリと機能に Orbit がある"
  if (Test-Path $key) {
    $entry = Get-ItemProperty $key
    Check ($entry.DisplayName -eq "Orbit") "${label}: 表示名が Orbit"
    Check ($entry.Publisher -eq "Luna Project") "${label}: 発行元が Luna Project"
  }
  Check (-not (Test-Path (Join-Path $uninstallRoot "Orbit Mail"))) "${label}: 旧名 (Orbit Mail) の登録が無い"
  Check (Test-Path (Join-Path $installDir "orbit-desktop.exe")) "${label}: %LOCALAPPDATA%\Orbit に入っている"
  Check (Test-Path (Join-Path $installDir "icons\orbit-mail.ico")) "${label}: ショートカットのアイコンがある"
  Check (-not (Test-Path $legacyDir)) "${label}: 旧名のフォルダーが無い"
  $link = Join-Path $programs "Orbit Mail.lnk"
  Check (Test-Path $link) "${label}: スタートメニューに Orbit Mail がある"
  if (Test-Path $link) {
    $shortcut = $shell.CreateShortcut($link)
    Check ($shortcut.TargetPath -eq (Join-Path $installDir "orbit-desktop.exe")) "${label}: スタートメニューの Orbit Mail が新しい場所を指す"
    Check ($shortcut.Arguments -eq "--app=mail") "${label}: スタートメニューの Orbit Mail の引数が --app=mail"
  }
  Check (-not (Test-Path (Join-Path $programs "Orbit.lnk"))) "${label}: スタートメニューに「Orbit」だけの項目が無い"
  $command = (Get-ItemProperty "HKCU:\Software\Classes\jp.lunaproject.orbit.mail\shell\open\command" -ErrorAction SilentlyContinue)."(default)"
  Check ($command -like "*\Orbit\orbit-desktop.exe*") "${label}: ログインから戻る URL が新しい場所に登録されている ($command)"
}

function Check-Removed([string]$label) {
  Check (-not (Test-Path (Join-Path $uninstallRoot "Orbit"))) "${label}: アプリと機能から消えた"
  Check (-not (Test-Path (Join-Path $installDir "orbit-desktop.exe"))) "${label}: 実行ファイルが消えた"
  Check (-not (Test-Path (Join-Path $programs "Orbit Mail.lnk"))) "${label}: スタートメニューの Orbit Mail が消えた"
  Check (-not (Test-Path (Join-Path $desktop "Orbit Mail.lnk"))) "${label}: デスクトップの Orbit Mail が消えた"
  Check (-not (Test-Path "HKCU:\Software\Classes\jp.lunaproject.orbit.mail")) "${label}: ログインから戻る URL の登録が消えた"
}

# 1. 旧名からの自動更新
if ($Legacy -ne "") {
  Write-Host "== 旧名 (Orbit Mail) からの自動更新"
  Check ((Run $Legacy @("/S")) -eq 0) "旧版: 入った"
  Check (Test-Path (Join-Path $uninstallRoot "Orbit Mail")) "旧版: アプリと機能に Orbit Mail がある"
  $hadDesktop = Test-Path (Join-Path $desktop "Orbit Mail.lnk")
  # 自動更新は、終了する本体からインストーラーを /P /UPDATE (/R /ARGS) で起動する。
  $recording = Start-Recording "update" 20
  Check ((Run $Setup @("/P", "/UPDATE")) -eq 0) "更新: インストーラーが成功した"
  Stop-Orbit
  Check-Installed "更新"
  if ($hadDesktop) {
    Check (Test-Path (Join-Path $desktop "Orbit Mail.lnk")) "更新: デスクトップの Orbit Mail が作り直された"
  }
  $recording.WaitForExit() | Out-Null

  Write-Host "== アンインストール (/S)"
  Check ((Run (Join-Path $installDir "uninstall.exe") @("/S")) -eq 0) "アンインストール: 成功した"
  Wait-Uninstaller
  Check-Removed "アンインストール"
}

# 2. 何も無い状態から、画面を出して入れる
Write-Host "== 新しく入れる (画面あり)"
$recording = Start-Recording "install" 25
Check ((Run $Setup @()) -eq 0) "新規: インストーラーが成功した"
Start-Sleep -Seconds 4
Check ($null -ne (Get-Process -Name "orbit-desktop" -ErrorAction SilentlyContinue)) "新規: 入れた後に Orbit が起動した"
Stop-Orbit
Check-Installed "新規"
Check (Test-Path (Join-Path $desktop "Orbit Mail.lnk")) "新規: デスクトップに Orbit Mail がある"
$recording.WaitForExit() | Out-Null

# 3. Orbit が動いている (閉じてもトレイに残る) ところへ入れ直す。確認を出さずに終わらせて、止まらずに入ること。
function Reinstall-Over-Running([string]$label, [string[]]$arguments, [string]$prefix) {
  Write-Host "== 動いている Orbit の上から入れる ($label)"
  Start-Process -FilePath (Join-Path $installDir "orbit-desktop.exe") -ArgumentList @("--app=mail") | Out-Null
  Start-Sleep -Seconds 6
  Check ($null -ne (Get-Process -Name "orbit-desktop" -ErrorAction SilentlyContinue)) "${label}: 入れる前に Orbit が動いている"
  $recording = Start-Recording $prefix 20
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $code = Run $Setup $arguments
  $seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
  Write-Host "  かかった時間: $seconds 秒"
  Check ($code -eq 0) "${label}: インストーラーが成功した"
  Check ($seconds -lt 60) "${label}: 60 秒以内に終わった ($seconds 秒)"
  Start-Sleep -Seconds 3
  Stop-Orbit
  Check-Installed $label
  $recording.WaitForExit() | Out-Null
}
Reinstall-Over-Running "入れ直し (画面あり)" @() "reinstall"
Reinstall-Over-Running "入れ直し (自動更新の引数)" @("/P", "/UPDATE") "reupdate"

# 3c. Orbit 以外 (ウイルス対策のソフトなど) が本体の exe を開いたままのとき。
#     名前を変えられる開き方なら古い exe をよけて入る。変えられない開き方なら、止まらずに失敗として終わる。
Write-Host "== ほかのプロセスが exe を開いたままの上から入れる"
$mainExe = Join-Path $installDir "orbit-desktop.exe"
$held = [System.IO.File]::Open($mainExe, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, ([System.IO.FileShare]"Read, Delete"))
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$code = Run $Setup @("/P", "/UPDATE")
$seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
$held.Dispose()
Check ($code -eq 0) "開いたまま (名前は変えられる): インストーラーが成功した"
Check ($seconds -lt 60) "開いたまま (名前は変えられる): 60 秒以内に終わった ($seconds 秒)"
Stop-Orbit
Check-Installed "開いたまま (名前は変えられる)"

$held = [System.IO.File]::Open($mainExe, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$code = Run $Setup @("/S")
$seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
$held.Dispose()
Check ($code -ne 0) "開いたまま (名前も変えられない): 失敗として終わった (終了コード $code)"
Check ($seconds -lt 60) "開いたまま (名前も変えられない): 60 秒以内に終わった ($seconds 秒)"
Check (Test-Path $mainExe) "開いたまま (名前も変えられない): 元の exe が残っている"
Check (@(Get-ChildItem (Join-Path $installDir "orbit-desktop.old-*.exe") -ErrorAction SilentlyContinue).Count -eq 0) "開いたまま: よけた古い exe が次のインストールで片付いた"
Stop-Orbit

# 3c. Orbit 以外 (ウイルス対策のソフトなど) が本体の exe を開いたままのとき。
#     名前を変えられる開き方なら古い exe をよけて入る。変えられない開き方なら、止まらずに失敗として終わる。
Write-Host "== ほかのプロセスが exe を開いたままの上から入れる"
$mainExe = Join-Path $installDir "orbit-desktop.exe"
$held = [System.IO.File]::Open($mainExe, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, ([System.IO.FileShare]"Read, Delete"))
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$code = Run $Setup @("/P", "/UPDATE")
$seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
$held.Dispose()
Check ($code -eq 0) "開いたまま (名前は変えられる): インストーラーが成功した"
Check ($seconds -lt 60) "開いたまま (名前は変えられる): 60 秒以内に終わった ($seconds 秒)"
Stop-Orbit
Check-Installed "開いたまま (名前は変えられる)"

$held = [System.IO.File]::Open($mainExe, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$code = Run $Setup @("/S")
$seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
$held.Dispose()
Check ($code -ne 0) "開いたまま (名前も変えられない): 失敗として終わった (終了コード $code)"
Check ($seconds -lt 60) "開いたまま (名前も変えられない): 60 秒以内に終わった ($seconds 秒)"
Check (Test-Path $mainExe) "開いたまま (名前も変えられない): 元の exe が残っている"
Check (@(Get-ChildItem (Join-Path $installDir "orbit-desktop.old-*.exe") -ErrorAction SilentlyContinue).Count -eq 0) "開いたまま: よけた古い exe が次のインストールで片付いた"
Stop-Orbit

# 4. アンインストールの確認の画面
Write-Host "== アンインストールの確認の画面"
$recording = Start-Recording "uninstall" 8
Start-Process -FilePath (Join-Path $installDir "uninstall.exe") | Out-Null
$recording.WaitForExit() | Out-Null
Stop-Orbit
Run (Join-Path $installDir "uninstall.exe") @("/S") | Out-Null
Wait-Uninstaller
Check-Removed "後片付け"

# ---- 画面とログの書き出し --------------------------------------------------------------------------------
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class OrbitWindows {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static List<string> List() {
    var list = new List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var t = new StringBuilder(256); var c = new StringBuilder(256); uint pid;
      GetWindowText(h, t, 256); GetClassName(h, c, 256); GetWindowThreadProcessId(h, out pid);
      list.Add(pid + " [" + c + "] " + t);
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@

# 撮った画面のうち、インストーラーの画面が写っているものの真ん中と最後を、ログに書き出す (小さな JPEG を base64 で)。
function Show-Screen([string]$prefix) {
  $hits = @()
  foreach ($file in (Get-ChildItem (Join-Path $Out "$prefix-*.png") -ErrorAction SilentlyContinue | Sort-Object Name)) {
    $bitmap = [System.Drawing.Bitmap]::FromFile($file.FullName)
    $pixel = $bitmap.GetPixel([int]($bitmap.Width / 2) - 150, [int]($bitmap.Height / 2) - 120)
    $bitmap.Dispose()
    if ($pixel.R -ge 14 -and $pixel.R -le 26 -and $pixel.G -ge 16 -and $pixel.G -le 28 -and $pixel.B -ge 36 -and $pixel.B -le 48) { $hits += $file }
  }
  Write-Host "  ${prefix}: インストーラーの画面が写っている画像は $($hits.Count) 枚"
  if ($hits.Count -eq 0) { return }
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
  $quality = New-Object System.Drawing.Imaging.EncoderParameters 1
  $quality.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]55)
  foreach ($index in @([int]($hits.Count / 2), ($hits.Count - 1)) | Select-Object -Unique) {
    $bitmap = [System.Drawing.Bitmap]::FromFile($hits[$index].FullName)
    $rect = New-Object System.Drawing.Rectangle ([int]($bitmap.Width / 2) - 240), ([int]($bitmap.Height / 2) - 170), 480, 340
    $crop = $bitmap.Clone($rect, $bitmap.PixelFormat)
    $stream = New-Object System.IO.MemoryStream
    $crop.Save($stream, $codec, $quality)
    Write-Host "SCREEN:${prefix}:${index}:$([Convert]::ToBase64String($stream.ToArray()))"
    $crop.Dispose(); $bitmap.Dispose(); $stream.Dispose()
  }
}
foreach ($prefix in @("install", "reinstall", "reupdate", "uninstall")) { Show-Screen $prefix }

# インストーラーが残した進み具合のログ (%TEMP%\orbit-installer.log)。
$installerLog = Join-Path $env:TEMP "orbit-installer.log"
Check (Test-Path $installerLog) "ログ: orbit-installer.log が作られた"
if (Test-Path $installerLog) {
  $lines = @(Get-Content $installerLog)
  Check (@($lines | Where-Object { $_ -like "*install: finished*" }).Count -ge 3) "ログ: 入れ終わりの行が 3 回分以上ある"
  Write-Host "  orbit-installer.log の最後の 20 行:"
  $lines | Select-Object -Last 20 | ForEach-Object { Write-Host "    $_" }
}

if ($failures.Count -gt 0) {
  Write-Host "確かめられなかったこと:"
  $failures | ForEach-Object { Write-Host " - $_" }
  exit 1
}
Write-Host "インストーラーの確認はすべて通りました。"
