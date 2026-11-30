# メールの検索の仕組み

検索欄の書き方と画面の動きは README の「検索」を参照。ここではサーバー側の仕組みをまとめる。
予定の検索は、末尾の「予定の検索」を参照。

## 期間の書き方

- Discord の検索に合わせてある。`after:D` (D より後) と `before:D` (D より前) はどちらもその日を含まない。その日を含めたいときは
  `during:` (`2026-11-10` はその日、`2026-11` はその月、`2026` はその年) を使う。
- `search-query.ts` は `after:D` を D の翌日の `since` の葉にする (葉の意味は「その日の 0 時以降」のまま)。`during:` は
  `@orbit/core` の `normalizeSearchPeriod` で期間 (from 以上 to 未満の日付) にし、SQL は `received_at` を from と to の 0 時で区切る。
  0 時は、クエリの `timeZone` で見る。`-after:` や `-during:` のように - を付けたものは条件にせず、ただの語として探す。
- URL の `since=` / `until=` (`routes/search.ts`) は今までどおり、どちらもその日を含む。
- 統合フォルダの「検索の書き方」の条件も同じ解釈を通る。この変更の前に保存した条件は、以前の意味 (その日を含む) のまま当てはまるように、
  マイグレーション 0060 で `after:` / `since:` の日付を 1 日前に書き換えた (`after:2026-11-01` → `after:2026-10-31`。
  あおいさんの依頼、2026-11-30)。語の区切り方は `tokenize` / `leafOf` と同じで、日付として読めないものと `-after:` はそのまま残す。

## 検索用の文字列 (`message_search`)

- メール 1 通に 1 行。`doc` は、件名・差出人・宛先 (To / Cc / Bcc)・本文を、それぞれ `mail_search_normalize` で
  そろえてから制御文字 `\x01` でつないだもの (`件名 \x01 差出人 \x01 宛先 \x01 本文`)。
- `mail_search_normalize` は NFKC (全角英数・半角カナなどをそろえる) → 小文字 → 空白・ゼロ幅文字・制御文字を除く。
  API と Web の `foldForSearch` (`search-fold.ts`) は同じそろえ方の写しで、目立たせる位置や抜粋、オフラインの検索に使う。
  変えるときは 3 か所をそろえること。
- 本文は、テキストがあればテキスト、無ければ HTML からタグ・スタイル・スクリプトを除いて文字参照を戻したもの
  (`mail_search_html_text`)、本文の取得前は冒頭の抜粋。
- `messages` への追加と、件名・宛先・本文などの変更のたびに、トリガー (`messages_search_sync`) が作り直す。
  既読などの変更では作り直さない。

## 索引 (`message_search_grams_idx`)

- `mail_search_grams(doc)` (1 文字ずつと、隣り合う 2 文字の組) の GIN 索引。拡張は使わない
  (pg_trgm は 3 文字の組なので、1〜2 文字の語では索引が効かなかった)。
- 語 (そろえたもの) が 1 文字ならその文字、2 文字以上なら隣り合う 2 文字の組 (`mail_search_query_grams`) で候補を引く。
  場所を限定しない 2 文字以下の語はこれで決まり、それ以外は `LIKE` (場所を限定するときは `split_part(doc, chr(1), n)`) で確かめる。
- よく出る語では、索引の語だけで新しい順に候補を取り、候補を 1 通ずつ確かめる (`routes/search.ts`)。
  確かめて残る割合が低い (語が離れて現れるだけのメールが多い) ときは、続きを索引と `LIKE` で探す。
- 索引で引くのは DB の関数 `mail_search_ids` (マイグレーション 0046) に任せる。副問い合わせに直接書くと、
  よく出る文字 (「a」や英語の「ca」「re」など) の語で DB が表を順に読み、1 通ずつ `mail_search_grams` を計算する計画を選ぶことがあった
  (1 通 約 1 ミリ秒で、10 万通では 30 秒以上)。関数に `SET enable_seqscan = off` を付けて、関数の中だけ必ず索引を使わせている。

## 更新した直後 (マイグレーション 0037)

- マイグレーションは、関数・表・トリガーを作り、以前の検索用の生成列と pg_trgm の索引を外すだけで、
  全件の書き換えも索引作りもしない (メールが多くても数秒で終わる)。
- 同期ワーカーが起動時に、行の無いメールの分を 1,000 通ずつ作り、そろったら `CREATE INDEX CONCURRENTLY` で索引を作る
  (`apps/worker/src/search-index.ts`。メールの読み書きは止めない)。ログに「検索の索引を作りました」と出れば完了。
  途中で止まっても、次の起動で続きから作る (作りかけの索引は作り直す。別の接続が作っている途中なら、終わるのを待つ)。
- API は、索引が有効ですべてのメールに行がそろうまで、索引を使わずに探す (結果は同じだが遅い)。そろったかは 30 秒ごとに確かめる。
- 計測 (疑似的な日本語メール 9.8 万通、x86 4 コアのクラウド環境): 行の作成 約 30 秒、索引の作成 約 4 分、索引の大きさ 約 230 MB。
  以前の 4 つの trigram 索引 (本文だけで約 360 MB) は外れる。

## 予定の検索 (`GET /v1/calendars/events/search`)

- 書き方の解釈 (`parseEventSearch`) と端末内の照合 (`matchEventSearch`) は `@orbit/core` の `event-search.ts` にあり、
  API と Web で共通。API は解釈した条件の木を `apps/api/src/lib/event-search-sql.ts` で SQL の条件 1 つにする
  (and / or / not の組み立てはメールの `search-sql.ts` と同じ)。SQL と `matchEventSearch` は同じ結果になるようにしてあり (`during:` だけは SQL が広めで、ルートが確かめる。下を参照)、
  `event-search-sql.test.ts` が実際の PostgreSQL で突き合わせている。片方を変えるときは、もう片方もそろえること。
- 検索欄では、メールと同じく OR とかっこを使わない (`grouping: false`)。条件が何も無ければ、何も返さない。
- 検索用の文字列は `event_search` (マイグレーション 0043)。予定 1 件に 1 行で、`doc` は
  `タイトル \x01 場所 \x01 メモ` (それぞれ `mail_search_normalize` でそろえたもの。メモは HTML ならタグを除いたもの)。
  `events` の追加と、タイトル・場所・メモの変更のたびにトリガー (`events_search_sync`) が作り直す。
  語は、メールと同じく `mail_search_grams(doc)` の索引 (`event_search_grams_idx`) で候補を引き、`LIKE` で確かめる
  (`title:` / `location:` / `notes:` のときは `split_part(doc, chr(1), n)` を確かめる)。予定はメールほど多くないので、
  候補を 1 件ずつ確かめるような工夫はしていない。
- 参加者 (`with:`) は、`event_attendees` の名前・アドレスと `events.organizer` (主催者) を、その場で
  `mail_search_normalize` してから `LIKE` で確かめる。索引は使わない。
- カレンダー (`calendar:`) は、名前の照合を DB でなく API の中で行う。利用者のカレンダーを読み、名前を `foldForSearch` で
  そろえて完全一致するものの ID で絞る。画面は誕生日・祝日のカレンダーをそれぞれ 1 つの「誕生日」「祝日」にまとめて出すので、
  `calendar:誕生日` / `calendar:祝日` は `isBirthdaysCalendar` / `isHolidaysCalendar` に当てはまるカレンダーも含む。索引は使わない。
- 期間の書き方は Discord の検索に合わせてある (メールも同じ)。`after:D` と `before:D` はどちらもその日を含まず、その日を含めたいときは
  `during:` を使う。解釈 (`parseEventSearch`) の時点で、`after:D` は D の翌日の `since` の葉にする。
  - `since` の葉は「その日以降にかかる」予定、`before` の葉は「その日より前に始まる」予定。日付の区切りは、クエリの `timeZone`
    (省略すると UTC) の 0 時。終日の予定は日付で比べる (終わりが無いか開始と同じなら、開始の翌日に終わるとみなす)。
  - 繰り返す予定は、回を展開せず原本 (と例外) の行で見る。`since` では、RRULE の `UNTIL` の日付がその日以降か `UNTIL` が無ければ
    (終わらないか、回数 `COUNT` で終わる。回数からの終わりは計算しない) 当てはまり、追加の回 (RDATE) にその日以降のものがあっても当てはまる。
    `before` は最初の回 (原本の開始) で見る。
  - `during:` (その日・その月・その年) は、繰り返す予定を `expandOccurrences` で展開し、期間の中に回があるか (EXDATE で除いた回は数えない)
    を正確に見る。SQL ではそれができないので、`during` の葉だけは当てはまる予定を必ず含む広めの条件にする
    (繰り返さない予定は期間と重なるか、RRULE がある予定は始まりが期間の終わりより前か、RDATE がある予定はすべて。NOT の中では絞らない)。
    `during:` があるとき (`hasEventSearchPeriod`)、ルートは候補を並び順どおりに取り、`matchEventSearch` で 1 件ずつ確かめて先頭 `limit` 件を返す。
- `is:recurring` は、RRULE か RDATE がある原本と、その回だけ変えた例外 (`parent_id` がある行)。
