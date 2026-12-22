# Windows 11 のウィジェットのプログラムと、登録用のパッケージ (ID だけのもの) を作る。
#   pwsh apps/desktop/windows-widgets/scripts/build.ps1 -Out <書き出し先> [-Version 1.2.3]
# <書き出し先>/widgets がインストーラーに入れるもの (scripts/ci-config.mjs)。
# - WINDOWS_CERTIFICATE_THUMBPRINT があれば、その証明書で署名したパッケージも入れる。
#   無ければ、Windows の開発者モードがオンの PC でだけ登録できる (src-tauri/src/widgets.rs)。
# - -SelfSigned は確認用。その場で作る自己署名の証明書を使い、公開の証明書だけを <書き出し先> に置く。
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [string]$Version = "0.0.0",
  [switch]$SelfSigned
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
# パッケージの版は 4 つの数字 (1.2.3-beta.1 の後ろは使えない)。
$packageVersion = ($Version -replace "[-+].*$", "") + ".0"

function Exec([scriptblock]$command) {
  & $command
  if ($LASTEXITCODE -ne 0) { throw "失敗 ($LASTEXITCODE): $command" }
}

$widgets = Join-Path $Out "widgets"
New-Item -ItemType Directory -Force $widgets | Out-Null
$Out = (Resolve-Path $Out).Path
$widgets = (Resolve-Path $widgets).Path
$work = Join-Path ([IO.Path]::GetTempPath()) "orbit-widgets-build"
Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
New-Item -ItemType Directory $work | Out-Null

Push-Location $root
Exec { cargo build --release --locked }
Pop-Location
Copy-Item "$root/target/release/orbit-widgets.exe" $widgets
Copy-Item "$root/target/release/orbit-widgets-probe.exe" $Out

# Windows App SDK のウィジェットの DLL と型の情報。実行環境を別に入れなくて済むよう、横に置く。
# src/bindings.rs も、この版の winmd から作っている。
$sdkVersion = "2.7.2"
$sdkHash = "ddffb412c45f0b42005ca181167b12ec9a60e02f9fe6cbbed36a93e08abd9b0f"
$sdk = Join-Path $work "widgets.zip"
Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.windowsappsdk.widgets/$sdkVersion/microsoft.windowsappsdk.widgets.$sdkVersion.nupkg" -OutFile $sdk
if ((Get-FileHash $sdk).Hash -ne $sdkHash) { throw "Windows App SDK のハッシュが違います" }
Expand-Archive $sdk (Join-Path $work "sdk")
Copy-Item "$work/sdk/runtimes-framework/win-$arch/native/Microsoft.Windows.Widgets.dll", "$work/sdk/metadata/Microsoft.Windows.Widgets.winmd" $widgets

$certificate = $null
if ($SelfSigned) {
  $certificate = New-SelfSignedCertificate -Type Custom -Subject "CN=Orbit widgets check" -KeyUsage DigitalSignature `
    -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(2) `
    -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
} elseif ($env:WINDOWS_CERTIFICATE_THUMBPRINT) {
  $certificate = Get-Item "Cert:\CurrentUser\My\$env:WINDOWS_CERTIFICATE_THUMBPRINT"
}
# パッケージの発行元は、署名の証明書の名前と同じでなければならない。
$publisher = if ($certificate) { $certificate.Subject } else { "CN=Luna Project" }

$package = Join-Path $widgets "package"
Remove-Item -Recurse -Force $package -ErrorAction SilentlyContinue
Copy-Item -Recurse "$root/package" $package
$manifest = (Get-Content "$package/AppxManifest.xml" -Raw).Replace("__VERSION__", $packageVersion).
  Replace("__PUBLISHER__", [Security.SecurityElement]::Escape($publisher))
[IO.File]::WriteAllText("$package/AppxManifest.xml", $manifest)

# 署名しないときも、マニフェストの間違いを見つけるためにパッケージにしてみる。
$tools = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\$arch\makeappx.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
$msix = Join-Path $work "orbit-widgets.msix"
Exec { & $tools.FullName pack /o /d $package /nv /p $msix }
if ($certificate) {
  $sign = @("sign", "/fd", "SHA256", "/sha1", $certificate.Thumbprint)
  if (-not $SelfSigned) { $sign += @("/tr", "http://timestamp.digicert.com", "/td", "SHA256") }
  Exec { & (Join-Path $tools.DirectoryName "signtool.exe") @sign $msix "$widgets\orbit-widgets.exe" }
  Copy-Item $msix $widgets
}
if ($SelfSigned) {
  Export-Certificate -Cert $certificate -FilePath (Join-Path $Out "orbit-widgets.cer") | Out-Null
  Remove-Item "Cert:\CurrentUser\My\$($certificate.Thumbprint)" -DeleteKey
}
Get-ChildItem -Recurse -File $widgets | Format-Table Length, FullName -AutoSize
