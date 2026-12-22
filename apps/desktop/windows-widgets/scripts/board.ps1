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
  $bitmap.Save((Join-Path $Out ("{0:D2}-{1}.png" -f $script:shot++, $name)))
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
Shoot "desktop"
Start-Process "ms-widgetboard:"
Start-Sleep -Seconds 12
Shoot "board"
Elements "ボードを開いた後"
Get-Process | Where-Object Name -Match "widget" | Format-Table Name, Id, SessionId | Out-String | Write-Host
$log = Join-Path $env:LOCALAPPDATA "Orbit Widgets Prototype\provider.log"
if (Test-Path $log) { Get-Content $log }
