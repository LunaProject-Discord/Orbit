# メール本文の外部の画像

メール本文の外部の画像 (差出人のサーバーなどから読み込む画像) は、読み込んだ時点で差出人に
「開いた日時」「IP アドレス」などが伝わることがある (開封確認の追跡画像)。Orbit は、追跡用の画像を
見分けて外したうえで、ほかの画像を表示する。設計と、サーバーと画面の間の型は
`packages/core/src/remote-images.ts` にある。

## 設定

設定で、次の 3 つから選ぶ (端末ごと)。

- **自動 (推奨)**: 迷惑メールのフォルダのメールは表示しない。それ以外は表示するが、追跡用の画像
  (下の 3 つの方法で見分けたもの) は外す。
- **すべて表示**: すべて表示する (追跡用の画像も外さない)。
- **常に確認**: メールごとに確認してから表示する。「画像を常に表示する差出人」に入れた差出人
  (アドレス単位・ドメイン単位) のメールは、確認なしで表示する。表示するときは、自動と同じく
  追跡用の画像を外す。

「画像を常に表示する差出人」は利用者ごとにサーバーに保存し、どの端末でも共通
(下の「許可した差出人」)。フリーメールや携帯・プロバイダーのメールのドメイン (gmail.com など、
だれでもアドレスを作れるもの) は、アドレス単位でだけ許可できる。

## 追跡用の画像の見分け方

次の 3 つのどれかに当たる画像を、追跡用として扱う。

1. **フィルタリングリスト**: 本文の画像の URL を、追跡を防ぐためのフィルタリングリスト
   (EasyPrivacy) と照合する。照合はサーバー (API) が行い、メールの詳細に `imageCheck` として付ける。
2. **メール配信サービスの開封確認の URL**: Web 向けのリストに載っていないことがある、配信サービス
   (SendGrid、Mailchimp、Amazon SES、HubSpot など) の開封確認の URL の形を、Orbit が持っている
   (`isKnownTrackerUrl`)。
3. **1x1 や非表示の画像**: 画面側が本文の HTML を読んで見分ける (下の「画面側の判定」)。

### フィルタリングリストとの照合 (サーバー)

- API は、DB に置いたリストから照合の仕組み (`@ghostery/adblocker` の `FiltersEngine`) を作って
  プロセス内に持つ (`apps/api/src/lib/image-filter.ts`)。読むのはネットワークの規則だけで、
  見た目を隠す規則 (cosmetic) は読まない。5 分に 1 回だけ DB の取得日時を見て、変わっていれば作り直す。
- メールの詳細 (`GET /v1/messages/:id`) を返すとき、本文 (HTML) があれば、そこから画像として
  読み込まれうる URL (`extractImageUrls`。https のものだけ、1 通 500 個まで) を取り出し、
  「メールとは無関係な第三者のページが読み込む画像」として照合する (`$third-party` の規則も当たる。
  例外の規則 `@@` は尊重する)。当たった URL を `imageCheck.blocked` に入れる。
- リストがまだ取得できていないとき、照合に失敗したときは `{ "listAt": null, "blocked": [] }`。
  画面側は残りの 2 つの方法だけで判定する。照合に失敗しても、メールの詳細の取得は失敗させない。

```json
"imageCheck": {
  "listAt": "2026-12-01T00:00:00.000Z",
  "blocked": ["https://tracker.example/open.gif?id=1"]
}
```

本文 (HTML) が無いメールや、一覧・会話 (スレッド) のように本文を返さない応答には付けない。

### 画面側の判定

画面側は、本文の HTML を `DOMParser` で読み (この文書は画像を読み込まない)、追跡用と判定した画像を
外してから本文の枠に入れる (`apps/web/src/lib/tracking-images.ts` の `filterTrackingImages`)。

- サーバーの照合の結果 (`imageCheck.blocked`) と、配信サービスの開封確認の URL (`isKnownTrackerUrl`) は、
  画像として読み込まれうる場所のすべてに当てる (img の src / srcset、picture の source、background 属性、
  video の poster、input type=image、SVG の image、style 属性と `<style>` の `url()`)。
- 形での判定は img と input type=image だけ:
  - 幅と高さ (属性か inline style) が両方とも 3px 以下。または片方が 1px 以下で、もう片方の指定が無い。
    幅 100% で高さ 1 の区切り線のような画像は外さない。
  - `hidden` 属性がある。または自分か 3 段までの祖先の inline style が `display:none`・
    `visibility:hidden`・`opacity:0`。ただし、メール側の `<style>` に display などを `!important` で
    指定する規則があるときは、class か id を持つ要素を「見えない」と決めない (スマホ向けに出し分けている
    画像を外さないため)。
- img は src と srcset を取り除き、要素は残す (レイアウトを保つ)。CSS は当たった `url()` だけを空にする。
- 外すものが無ければ、本文の HTML は元の文字列のまま使う。
- 端末に保存済みの古い詳細には `imageCheck` が無い。そのときは残りの 2 つの判定だけで外す。

メールごとの段階は 3 つ (`apps/web/src/lib/remote-image-level.ts`): 読み込まない (本文の枠の CSP が
`img-src data:`)、追跡用を外して読み込む、すべて読み込む。迷惑メールかどうかは、そのメール自身が
入っているフォルダの役割で決める (統合フォルダや検索から開いたときも同じ)。

## フィルタリングリストの取得

- 使うリストは EasyPrivacy (`https://easylist.to/easylist/easyprivacy.txt`)。
- worker が 1 日 1 回取得し、本文を DB (`image_filter_lists`) に置く (`packages/db/src/image-filter-lists.ts`)。
  前回の ETag / Last-Modified を送り、変わっていなければ (304) 確認した日時だけを進める。
- 取得できないとき (接続できない、HTTP のエラー、20 MB を超える、Adblock 形式でない応答 (HTML の
  エラーページなど)) は、前回のリストをそのまま使い続け、1 時間後にやり直す。失敗の理由は
  `GET /v1/remote-images` の `lists[].lastError` で見える。
- **サーバーから easylist.to へ HTTPS で出られる必要がある**。出られない環境では、リストとの照合は
  行われない (残りの 2 つの方法だけになる)。

### ライセンス

EasyPrivacy は GPLv3 か CC BY-SA 3.0 (どちらかを選べる) の二重ライセンス。Orbit のリポジトリや
アプリには同梱せず、サーバーが実行時に公式の配布元から取得して使う。

### 変える・止める

環境変数 `IMAGE_FILTER_LISTS` (worker が読む) で変える。

| 値 | 動き |
| --- | --- |
| 書かない | EasyPrivacy を使う |
| URL (カンマ区切りで複数) | それらを取得して、まとめて照合に使う。Adblock 形式のリストであること |
| 空 (`IMAGE_FILTER_LISTS=`) | 取得しない。DB のリストも消し、リストとの照合は行わない |

設定から外した URL のリストは、worker の次の確認 (1 分以内) で DB から消える。http(s) の URL で
ないものを書くと、worker は起動時に止まる。

## 限界

- 送り主の独自ドメインから配られる追跡画像や、受信者ごとに URL を変える画像のうち、リストにも
  配信サービスの URL の形にも当たらず、見た目も普通の画像のものは見分けられない。
- 判定はすり抜けうる (リストに載る前の新しい追跡、本文を正規表現で読むサーバー側の拾い漏れなど)。
  確実に防ぎたいときは「常に確認」にする。

## 許可した差出人

`image_allowed_senders` (利用者ごと。`kind` は `address` か `domain`、`value` は小文字にした
アドレスかドメイン。利用者ごとに 1000 件まで)。変えると、利用者のほかの端末に取り直しを知らせる
(設定と同じ `resync`)。

| メソッドとパス | 内容 |
| --- | --- |
| `GET /v1/remote-images` | `{ senders, lists }` (`RemoteImageSettings`)。`senders` は足した順、`lists` はリストの状態 (本文は返さない) |
| `POST /v1/remote-images/senders` | `{ "kind": "address" \| "domain", "value": "..." }` を足す。`cleanImageSender` でそろえ、同じものが既にあればそれを返す (200。新しく足したら 201)。応答は `{ sender }`。形が合わなければ 400 (`invalid_sender`)、1000 件を超えるなら 409 (`too_many_senders`) |
| `DELETE /v1/remote-images/senders/:id` | 外す (自分のものだけ。無ければ 404)。204 |
