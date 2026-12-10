# 既定のメール・カレンダーアプリにする

Orbit を OS の「既定のアプリ」として選べるようにするしくみ。設定 > システム > 「既定のアプリ」から選べる
(デスクトップ版と Android アプリだけに出る)。

| OS | 名乗り出る所 | 受け取るリンク | 既定にする操作 |
| --- | --- | --- | --- |
| Windows (setup.exe) | `windows/orbit.nsh` の `NSIS_HOOK_POSTINSTALL` (HKCU の `RegisteredApplications` と ProgID `Orbit.mailto` / `Orbit.webcal`) | mailto:, webcal:, webcals: | 設定の「既定のアプリ」(`ms-settings:defaultapps?registeredAppUser=Orbit`) を開き、利用者が選ぶ。Windows 10 以降、アプリが自分で既定になることはできない |
| Windows (MSI) | `windows/default-apps.wxs` (HKLM) | 同上 | `registeredAppMachine=Orbit` |
| macOS | `tauri.macos.conf.json` の deep-link の schemes (Info.plist の CFBundleURLTypes) | mailto:, webcal:, webcals: | `NSWorkspace.setDefaultApplication(at:toOpenURLsWithScheme:)` で mailto: だけ。OS の確認が出る (macOS 12 以降) |
| Linux | `linux/orbit.desktop` の MimeType (Exec に `%u`) | mailto:, webcal:, webcals: | deep-link プラグインの `register` (xdg-mime default) |
| Android | `AndroidManifest.xml` の VIEW / SENDTO (mailto:)、SEND (text/plain、message/rfc822) | mailto:、「メールで送る」 | Android にメールの「役割」は無いので、選択画面で「常時」を選んでもらう。ほかのアプリが既定なら、そのアプリの情報の画面 (「デフォルトで開く」) を開く |
| iOS | (未対応) | | 下記 |

## 届いたリンクの流れ

- デスクトップ版: `src/default_apps.rs`。Windows と Linux は起動の引数 (起動中なら単一インスタンスのプラグインが渡す)、
  macOS は deep-link プラグインの `on_open_url`。mailto: はメインウィンドウ、webcal: はカレンダーのウィンドウを出し、
  合図のイベントを送って URL を預かる。画面は `take_pending_mailto` / `take_pending_webcal` で受け取る。
  更新のための再起動では、最初の起動の引数のリンクをもう一度開かない。
- Android: `ComposeIntents.java` が Intent を読み、`MainActivity` が預かる。画面は `AppShell.takeComposeRequest`。
  添付ファイル (EXTRA_STREAM) はまだ引き継がず、画面が「添付ファイルは引き継げませんでした」と知らせる。
- 画面: `apps/web/src/lib/default-apps.ts` と `lib/mailto.ts`。mailto: は RFC 6068 の to / cc / bcc / subject / body を読み、
  メールの画面 (`mail-app.tsx` の `handleComposeRequest`) が新しいメールの作成画面を開く (作成画面を開く場所の設定に従う)。
  webcal: は https: にして、カレンダーの「URL で購読」を入れた状態で開く。

## iOS

iOS で既定のメールアプリとして選べるようにするには、Apple の **Default Mail App Entitlement**
(`com.apple.developer.mail-client`) が要る。Apple に申請して許可を受け、その権限付きのプロビジョニングプロファイルで
署名する必要がある。許可の条件 (Apple の資料による): mailto: を開くと作成画面が出ること、任意のあて先へ送れること、
任意の差出人から受け取れることなど。

iOS のアプリ本体はまだ無いので、コードでできるのは今のところ画面側 (lib/mailto.ts の読み取り、作成画面を開く処理) の
共有まで。iOS のアプリを作るときに、Info.plist の `CFBundleURLTypes` に mailto を足し、`application(_:open:options:)`
で受け取った URL を画面へ渡す。カレンダーには iOS の「既定のカレンダーアプリ」のしくみは無い。

## 確認していないこと

- Windows・macOS・Android の実機での動作 (クラウドの環境ではビルドとテストだけ)。
- MSI でのレジストリの登録。
