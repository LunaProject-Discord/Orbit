-- カレンダーごとの終日の予定の既定の通知 (null は利用者ごとの既定に従う)。
ALTER TABLE "calendars" ADD COLUMN "default_all_day_reminders" jsonb;
