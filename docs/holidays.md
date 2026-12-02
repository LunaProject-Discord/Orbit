# 祝日のカレンダー

祝日は、Google カレンダーが公開している祝日のカレンダーの ICS をサーバーが取得して表示する。
Google アカウントは要らない。

- 取得元: `https://calendar.google.com/calendar/ical/<ID>/public/basic.ics`
- ID: `<言語>.<地域>.official#holiday@group.v.calendar.google.com` (例 `ja.japanese.official#holiday@…`)
- `.official` は法定の祝日だけの版。付けないと行事 (母の日、七夕など) も入るので、Orbit は `.official` を使う。

## 設定

設定の「カレンダー > 祝日」で、国や地域 (10 か所まで) と祝日名の言語を選ぶ。すべての端末で共通
(`user_settings.calendar_holidays`)。保存していない利用者は、日本・日本語 (祝日は既定でオン)。
すべて外すと祝日を出さない。

- 国や地域の一覧は `packages/core/src/holiday-regions.ts` の `HOLIDAY_REGIONS` (48 か所)。
- 2 か所以上を選んだときは、いちばん上の国や地域の祝日だけ、日付を日曜日と同じ色にする
  (「休日の色にする祝日」で選ぶ)。ほかの国や地域の祝日は予定として出すだけ。
- 祝日名の言語は「日本語」「英語」「その国や地域の言語」。Google のデータで祝日名が訳されているのは、
  その国や地域の言語と英語だけなので、「日本語」でも日本以外の祝日名は英語になる。

## 取得と保存

- カレンダーは国や地域ごとに 1 つ (`calendars.source = 'holidays'`、`remote_id` が国や地域の ID、
  `url` が取得元)。画面では 1 つの「祝日」にまとめて出す。
- worker が 1 日に 1 回取得する。設定で国や地域を足したときは、API がその場で最初の取得を行う。
- Google の応答には ETag も Last-Modified も無く、DTSTAMP は取得のたびに変わる。入れた予定の
  ハッシュを `calendars.etag` に持ち、変わっていなければ何も書かない。
- 取得できないとき (接続できない、HTTP のエラー、空の応答) は、前回の祝日をそのまま残し、1 時間後に
  やり直す。7 日続いたら、カレンダーにエラーを出す (一度も取得できていないときはすぐ出す)。
- Google のデータは 11 年分ほど (2026-11-30 時点で 2021〜2031 年) しか無い。日本だけは、その前後の年を
  Orbit が持っているデータ (内閣府の一覧と、その先の計算。`holidays-jp.ts`) で補う (2000 年から今年の
  10 年後まで)。取得できるまでのあいだも、日本は持っているデータを出す。

## アカウントの祝日

Google・Microsoft のアカウントにある祝日のカレンダー (Google の
`<言語>.<地域>[.official]#holiday@group.v.calendar.google.com`、Outlook の「日本 の休日」
「United States holidays」など) は、そのままは画面に出さない。どの国や地域の祝日かを調べ、
その国や地域を Orbit の祝日の設定に足して、Orbit の祝日として出す (あおいさんの希望)。

- 国や地域の判定は `packages/core/src/account-holidays.ts` の `accountHolidayRegion`。Google は ID の
  地域の部分を `HOLIDAY_REGIONS` の `google` (無ければ Orbit の ID) と突き合わせる。Outlook は名前の
  国や地域の部分を、`HOLIDAY_REGIONS` の日本語と英語の名前と、別の書き方 (「米国」「UK」など) と
  突き合わせる。分からないもの (キリスト教の祝日など、国や地域ではないもの) は null。
- worker がアカウントのカレンダーの一覧を取り込んだあと (`AccountCalendarSync.syncCalendarList`)、
  判定できた国や地域を設定に足す (`adoptAccountHolidayRegions`)。足した国や地域のカレンダーは
  その場で作り、取得は worker の次の確認 (1 分以内) で始まる。
  - 一度取り込んだ国や地域は `calendar_holidays.fromAccounts` に残す。利用者が設定から外しても、
    足し直さない。設定の保存 (PUT /v1/settings/calendar-holidays) も `fromAccounts` は残す。
  - 選んだ国や地域の後ろに足す (休日の色にする国や地域は変えない)。10 か所を超える分は足さないが、
    取り込み済みにはする (後で空きができても勝手には足さない)。
  - 保存していない利用者 (日本) は、日本を残したまま足す。
  - この仕組みより前からあるアカウントも、次に一覧を取り込んだときに一度だけ足す
    (以前に外していた国や地域が、一度だけ戻ることがある)。
- API はカレンダーに `holidayRegion` (判定できた国や地域。ほかは null) を付ける。web はそれが付いた
  アカウントの祝日を、サイドバー・予定の表示・検索・カレンダーの選択・通知の設定のどこにも出さない
  (`isHiddenAccountHolidays`。端末の控えは予定を見分けるために全部を持つ)。予定の検索
  (GET /v1/calendars/events/search) もサーバーで除く。
- 通知もしない (`calendarNotifies` が false。以前にオンにしていても)。オンにしていたカレンダーは、
  worker が変更を記録して、通知の控えを作り直させる。
- 国や地域の分からないアカウントの祝日は、これまでどおり「祝日」にまとめて出す。

## 以前の固定のデータからの移行

以前の「日本の祝日」(アプリが持つ固定のデータ) は、マイグレーション 0057 で日本のカレンダーとして
引き継ぐ (同じカレンダーなので、表示や通知の設定はそのまま)。予定は残り、worker の最初の取得で
Google のデータに入れ替わる。

## 国や地域を足すとき

`HOLIDAY_REGIONS` に足す前に、`en.<地域>.official` と、その国や地域の言語の版が取得できることを
確かめる。地域の名前は Google の決め方が一定でない (`japanese`、`usa`、`uk`、`th`、`jewish` など)。

## 行事 (祝日以外の日)

設定の「祝日以外の行事も表示」をオンにすると、`.official` の付かない版を取得し、大晦日・ひな祭り・
クリスマスなどの行事も出す (`user_settings.calendar_holidays.observances`、既定はオフ)。
Google の説明は、祝日が 1 行 (「祝日」「Public holiday」)、行事が 2 行 (「祭日」「Observance」と
隠し方の案内) なので、2 行目のある予定を行事とみなし、説明を「行事」(日本語) / 「Observance」
(英語・その国や地域の言語) に置き換える。行事の日は休日の色にしない (`isHolidayObservance`)。

アカウントの祝日のカレンダーが行事入りの版 (Google の既定の「日本の祝日」など、ID に
`.official` が無いもの) で、利用者がまだこの設定を変えていなければ、取り込むときにオンにする
(アカウントで見えていた大晦日などが消えないように)。
