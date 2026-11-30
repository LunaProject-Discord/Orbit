ALTER TABLE "user_settings" ADD COLUMN "calendar_holidays" jsonb;--> statement-breakpoint
-- これまでの「日本の祝日」(アプリが持つ固定のデータ) を、Google の公開している祝日のカレンダーから
-- 取得する形へ移す (国や地域 jp、日本語)。予定はそのまま残し、worker が次の確認で取得して入れ替える
-- (取得できないあいだは、いまの予定のまま)。
UPDATE "calendars"
SET "remote_id" = 'jp',
    "url" = 'https://calendar.google.com/calendar/ical/ja.japanese.official%23holiday%40group.v.calendar.google.com/public/basic.ics',
    "etag" = NULL,
    "last_synced_at" = NULL
WHERE "source" = 'holidays' AND "remote_id" IS NULL;
