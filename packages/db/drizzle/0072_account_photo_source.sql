ALTER TABLE "accounts" ADD COLUMN "photo_source" text;--> statement-breakpoint
-- 0071 で保存した写真の取得元を写す (accounts は利用者のアカウントの数だけなので軽い)。
UPDATE "accounts" SET "photo_source" = "account_photos"."source" FROM "account_photos" WHERE "account_photos"."account_id" = "accounts"."id" AND "account_photos"."hash" IS NOT NULL;
