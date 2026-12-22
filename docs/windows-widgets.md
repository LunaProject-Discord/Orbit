# Windows 11 のウィジェット

Windows 11 のウィジェット ボード (`Win + W`) に、Orbit の「メール」と「予定」を置けます。中身はデスクトップ版のインストーラー (setup.exe) に入っています。Windows 10 にはウィジェット ボードが無いので使えません。

| 種類 | 小 | 中 | 大 |
| --- | --- | --- | --- |
| メール | 未読の数と、新しい 1 通 | 新しい 3 通 | 新しい 6 通 |
| 予定 | 今日の次の 1 件と残りの件数 | 今日とこれからの予定 | 今月のカレンダーと予定 |

- 行を押すと、Orbit でそのメールや予定を開きます。中と大には「メールを作成」「予定を作成」のボタンもあります。
- ログインはデスクトップ版のものを使います。ログアウトすると、ウィジェットの内容と控えも消えます。
- 「予定」に出すカレンダーと色は、その PC のカレンダーの画面の表示に合わせます (一度もカレンダーを開いていなければ、サーバーの設定に従います)。
- 日付と時刻は、設定の書式に従います。
- ウィジェット ボードを開いたときと、開いている間は約 1 分ごとに取得し直します。Orbit を起動していなくても動きます。
- サーバーに `/v1/widgets/*` が要ります。古いサーバーでは「サーバーの更新が必要です」と出ます。

## 使えるようにする

ウィジェットの一覧に出すには、Windows への登録 (ID だけのパッケージの登録) が要ります。登録は、Orbit が起動のたびに裏で確かめて行います。方法は 2 つあります。

1. **署名したパッケージ** (`WINDOWS_CERTIFICATE` を登録したビルド): 何もしなくても登録されます。証明書は、Windows が信頼する認証局のものが要ります。
2. **開発者モード** (証明書が無いビルド): その PC で **設定 → システム → 詳細設定** (版によっては **プライバシーとセキュリティ → 開発者向け**) の **開発者モード** をオンにして、Orbit を起動し直します。署名の無いアプリを入れられるようになる設定なので、自分の PC でだけ使ってください。元に戻すときは同じ所でオフにします。

登録できたら、`Win + W` → **+** (ウィジェットを追加) → **Orbit** から置きます。

一覧に出ないときは、次のファイルに理由が書いてあります。

| ファイル | 中身 |
| --- | --- |
| `%LOCALAPPDATA%\jp.lunaproject.orbit\widgets\registration.txt` | 登録の結果 |
| `%LOCALAPPDATA%\Packages\LunaProject.OrbitWidgets_…\LocalCache\Local\Orbit Widgets\provider.log` | ウィジェットのプログラムの記録 (件名や予定の名前は書きません) |

登録だけを外すには、PowerShell で `Get-AppxPackage LunaProject.OrbitWidgets | Remove-AppxPackage` を実行します (次に Orbit を起動すると、また登録します)。Orbit をアンインストールすると、登録も消えます。

## しくみ

- `apps/desktop/windows-widgets` は、ウィジェット ボードが COM で起動する小さなプログラム (`orbit-widgets.exe`、Rust) です。サーバーから取得し、Adaptive Cards の形で渡します。使われなくなると自分で終わります。
- デスクトップ版の本体とは、次のものだけでつながります (`src-tauri/src/widgets.rs` と `windows-widgets/src/config.rs`)。
  - 接続先とログイン: Windows の資格情報マネージャーの `jp.lunaproject.orbit/widgets`
  - カレンダーの表示と色: `%LOCALAPPDATA%\jp.lunaproject.orbit\widgets\calendars.json`
  - 描き直しの合図: COM で起動する (起動されると、置いてあるものをすべて描き直す)
  - 押したとき: `orbit-desktop.exe --open=<開く所>` (`src-tauri/src/launch.rs` の `open_target`)
- インストール先の `widgets\` に、プログラム、Windows App SDK の DLL と型の情報 (`Microsoft.Windows.Widgets.dll` / `.winmd`)、マニフェスト (`package\`)、署名したパッケージ (`orbit-widgets.msix`、証明書があるときだけ) を置きます。パッケージは ID を付けるためだけのもので、プログラムはインストール先のものが動きます (外部の場所のパッケージ)。
- マニフェストの `windows.activatableClass.proxyStub` は、ウィジェット ボードとの間で `IWidgetProvider` を受け渡すのに要ります。無いと呼び出しが `E_NOINTERFACE` で失敗します。
- MSI で入れたときも登録しますが、MSI のアンインストールでは登録が残ります。上のコマンドで外してください。

## 変えるとき

- 見た目は `src/cards.rs` です。`ORBIT_WIDGET_CARDS=<フォルダー> cargo test` で見本のカード (ひな形と中身の JSON) を書き出せるので、Adaptive Cards の表示の道具に読ませて確かめます。Linux と macOS でも動きます。
- 件名などは必ず中身 (data) に入れ、ひな形には入れません (`${…}` が式として解釈されるため)。
- `src/bindings.rs` は、`Microsoft.Windows.Widgets.winmd` から windows-bindgen で作ったものです。
- `.github/workflows/windows-widgets.yml` が、Windows で登録・呼び出し・見本のサーバーからの取得・更新までを確かめます (`scripts/check.ps1`)。インストーラーから登録されることは `desktop.yml` が確かめます。

## 確認できていないこと

- 実物のウィジェット ボードに置いたときの見た目と、押したときの動き (GitHub Actions の Windows 11 では、ウィジェットの土台を入れられず置けません)。
- 認証局の証明書で署名したときの登録 (自己署名の証明書では確認済み)。
