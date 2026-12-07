# アカウントのプロフィール写真

アカウントのアイコンに、Google / Microsoft のプロフィール写真や自分で載せた画像を使う仕組み (段取り A・B)。
設計の全体 (相手の写真は Contacts と一緒に作る、など) は設計書を参照。

## 取得

| アカウント | 取得元 | 権限 |
|---|---|---|
| Microsoft (Graph) | `GET /me/photos/240x240/$value`、無ければ `/me/photo/$value` (無いと 404) | User.Read (メールだけ・カレンダーだけのどちらの権限にも入っている) |
| Google (Gmail) | userinfo の `picture` を、サーバーが `=s240-c` にして取る (`*.googleusercontent.com` の https だけ) | `profile` (`GOOGLE_IDENTITY_SCOPES`、どの機能でも求める) |
| そのほか | なし (自分で画像を載せる) | |

- ログインの完了時 (`/v1/accounts/{google,microsoft}/complete`) に、受け取ったアクセストークンで取る (応答は待たせない)。
- 同期中のアカウントは、worker が同期と同じトークンで 1 日に 1 回ほど確かめ直す (`AccountPhotoRefresher`、失敗しても 6 時間は試さない)。
  Google は `picture` の URL が変わっていなければ画像を取り直さない。カレンダーだけのアカウントはログインのときだけ取る。
- 写真を使う前に追加した Google のアカウントは `profile` が無い (`photoConsent: "required"`)。設定のアイコンの「写真」から
  ログインし直すと取れる。メールやカレンダーはログインし直さなくても使える (知らせは出さない)。

## 保存と表示

- `account_photos` (アカウントごと 1 行、アカウントを消すと消える)。写真が無かったことも `data = null` で覚える。
  利用者ごとの非公開のデータなので、全利用者で共有する `sender_icons` には入れない。
- `accounts.photo_hash` は写真の SHA-256 の先頭 16 文字。変わったら変更履歴 (account の upsert) で端末に知らせる。
- `accounts.photo_icon` (標準 true): アイコン (`icon`) を選んでいなければ写真を出す。「アイコンを外す」で false (色の点)。
- `GET /v1/accounts/:id/photo?v=<hash>` は本人だけ。端末は `lib/account-photo.ts` で blob の URL にして、
  `AccountMark` (サイドバー・作成画面の差出人・設定など) に出す。
- SVG はスクリプトを書けるので受け取らない (JPEG / PNG / GIF / WebP、256KB まで)。

## 自分で載せる画像 (段取り B)

- 設定のアイコンの「写真」から画像を選ぶと、端末が中央を正方形に切り抜いて 256px の JPEG にし (`squarePhoto`)、
  `PUT /v1/accounts/:id/photo` (本文は画像そのもの) で送る。サーバーは先頭のバイトで形式を確かめる (`accountPhotoFromUpload`、
  SVG は断る 415 `unsupported_image`、256KB を超えると 413 `photo_too_large`)。
- `accounts.photo_source` は今の写真の出どころ (`microsoft` / `google` / `upload`)。`upload` の間は worker もログインも
  上書きしない。`DELETE /v1/accounts/:id/photo` で外すと、次の確かめ直しでサービスの写真に戻る。

## 差出人のアイコンに自分の写真を出す

- 端末はアカウントのアドレスと写真の hash を覚え (`setKnownAccounts`)、`SenderAvatar` の `own` が立つとき
  (送信済み・下書きの一覧の宛先側、送信済みフォルダのメール、自分が送った会話の行) に自分の写真を出す。
- 受信したメールの差出人が自分のアドレスでも、偽れるので、送信元を確認できた (`isVerifiedSender`) ときと、連絡先の行だけ出す。
- 写真を出したときも BIMI の緑の盾は別に確かめて右下に付ける (画像と盾を切り離した)。写真があれば Gravatar・ファビコンは取りに行かない。
