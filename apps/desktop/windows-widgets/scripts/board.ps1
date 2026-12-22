# Windows 11 のウィジェット ボードを開いて、Orbit のウィジェットを置いてみる (CI 用。画面は Out に残す)。
param(
  [Parameter(Mandatory = $true)][string]$Build,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = "Stop"
if (-not $env:CI) { throw "CI でだけ動かします" }
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$installDir = Join-Path $env:LOCALAPPDATA "Orbit"
$script:shot = 0

function Shoot([string]$name) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $file = Join-Path $Out ("{0:D2}-{1}.jpg" -f $script:shot++, $name)
  $bitmap.Save($file, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  # 成果物を取り出せない所からも見られるよう、記録にも残す。
  $encoded = [Convert]::ToBase64String([IO.File]::ReadAllBytes($file))
  Write-Host "IMAGE-BEGIN $name"
  for ($i = 0; $i -lt $encoded.Length; $i += 4000) { Write-Host $encoded.Substring($i, [Math]::Min(4000, $encoded.Length - $i)) }
  Write-Host "IMAGE-END"
}
function Elements([string]$label) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  Write-Host "-- $label"
  foreach ($window in $root.FindAll("Children", [System.Windows.Automation.Condition]::TrueCondition)) {
    Write-Host "  窓: 「$($window.Current.Name)」 $($window.Current.ClassName) pid=$($window.Current.ProcessId)"
    if ($window.Current.Name -notmatch "Widget|ウィジェット") { continue }
    foreach ($item in $window.FindAll("Descendants", [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($item.Current.Name) { Write-Host "    [$($item.Current.ControlType.ProgrammaticName -replace 'ControlType.')] $($item.Current.Name) #$($item.Current.AutomationId)" }
    }
  }
}

Add-AppxPackage -Register "$Build/package/AppxManifest.xml" -ExternalLocation $installDir
# 初めてのサインインの設定の画面が前に出ていれば、閉じる。
Get-Process WWAHost, UserOOBEBroker -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
Shoot "desktop"

function Find-Item([string]$pattern) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  foreach ($window in $root.FindAll("Children", [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($window.Current.ClassName -ne "WindowsDashboard") { continue }
    foreach ($item in $window.FindAll("Descendants", [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($item.Current.Name -match $pattern -and $item.Current.ControlType.ProgrammaticName -match "Button|ListItem|TreeItem") { return $item }
    }
  }
}
function Press([string]$pattern, [int]$seconds = 20) {
  for ($i = 0; $i -lt $seconds; $i++) {
    $item = Find-Item $pattern
    if ($item) {
      Write-Host "押す: $($item.Current.Name)"
      foreach ($p in "Invoke", "SelectionItem") {
        $found = $null
        $type = "System.Windows.Automation.${p}Pattern" -as [type]
        if ($item.TryGetCurrentPattern($type::Pattern, [ref]$found)) {
          if ($p -eq "Invoke") { $found.Invoke() } else { $found.Select() }
          return $true
        }
      }
    }
    Start-Sleep -Seconds 1
  }
  Write-Host "見つからない: $pattern"
  return $false
}

Start-Process "ms-widgetboard:"
if (Press "^Install$" 20) {
  # ウィジェットの土台 (Microsoft のパッケージ) が入るのを待つ。
  for ($i = 0; $i -lt 45 -and -not (Get-AppxPackage *WidgetsPlatformRuntime*); $i++) { Start-Sleep -Seconds 2 }
  Get-AppxPackage | Where-Object Name -Match "Widget" | ForEach-Object { Write-Host "  $($_.PackageFullName)" }
  Start-Sleep -Seconds 8
}
Shoot "board"
Elements "ボードを開いた後"
if (Press "Add widgets|ウィジェットを追加" 15) {
  Start-Sleep -Seconds 4
  Shoot "picker"
  Elements "追加の画面"
}
$log = "$env:LOCALAPPDATA\Packages\LunaProject.OrbitWidgets_abrswg727xaf6\LocalCache\Local\Orbit Widgets Prototype\provider.log"
if (Test-Path $log) { Get-Content $log }
