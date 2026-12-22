# ウィジェットの配り手と、登録用のパッケージ (ID だけのもの) を作る。
#   pwsh apps/desktop/windows-widgets/scripts/build.ps1 -Out <書き出し先>
# 署名は、その場で作る自己署名の証明書で行う (試作用。秘密鍵は書き出さず、公開の証明書だけを Out に置く)。
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [string]$Version = "0.1.0.0"
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
$publisher = "CN=Luna Project Orbit Prototype" # app.manifest の publisher と同じにする
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }

function Exec([scriptblock]$command) {
  & $command
  if ($LASTEXITCODE -ne 0) { throw "失敗 ($LASTEXITCODE): $command" }
}

New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
$work = Join-Path ([IO.Path]::GetTempPath()) "orbit-widgets-build"
Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
New-Item -ItemType Directory $work | Out-Null

Push-Location $root
Exec { cargo build --release --locked }
Pop-Location
Copy-Item "$root/target/release/orbit-widgets.exe", "$root/target/release/orbit-widgets-probe.exe" $Out

# Windows App SDK のウィジェットの DLL と型の情報。実行環境を別に入れなくて済むよう、横に置く。
$sdkVersion = "2.7.2"
$sdkHash = "ddffb412c45f0b42005ca181167b12ec9a60e02f9fe6cbbed36a93e08abd9b0f"
$sdk = Join-Path $work "widgets.zip"
Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.windowsappsdk.widgets/$sdkVersion/microsoft.windowsappsdk.widgets.$sdkVersion.nupkg" -OutFile $sdk
if ((Get-FileHash $sdk).Hash -ne $sdkHash) { throw "Windows App SDK のハッシュが違います" }
Expand-Archive $sdk (Join-Path $work "sdk")
Copy-Item "$work/sdk/runtimes-framework/win-$arch/native/Microsoft.Windows.Widgets.dll", "$work/sdk/metadata/Microsoft.Windows.Widgets.winmd" $Out

$package = Join-Path $work "package"
Copy-Item -Recurse "$root/package" $package
$manifest = (Get-Content "$package/AppxManifest.xml" -Raw).Replace("__VERSION__", $Version).Replace("__PUBLISHER__", $publisher)
[IO.File]::WriteAllText("$package/AppxManifest.xml", $manifest)
# 開発者モードでの登録 (署名なし) にも使えるよう、展開したままのものも渡す。
Copy-Item -Recurse -Force $package (Join-Path $Out "package")

$tools = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\$arch\makeappx.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
$msix = Join-Path $Out "orbit-widgets.msix"
Exec { & $tools.FullName pack /o /d $package /nv /p $msix }

$certificate = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature `
  -FriendlyName "Orbit widgets prototype" -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddMonths(6) `
  -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
Exec { & (Join-Path $tools.DirectoryName "signtool.exe") sign /fd SHA256 /sha1 $certificate.Thumbprint $msix }
Export-Certificate -Cert $certificate -FilePath (Join-Path $Out "orbit-widgets.cer") | Out-Null
Remove-Item "Cert:\CurrentUser\My\$($certificate.Thumbprint)" -DeleteKey
Get-ChildItem $Out | Format-Table Name, Length
