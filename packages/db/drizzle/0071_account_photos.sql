CREATE TABLE "account_photos" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"content_type" text,
	"data" "bytea",
	"hash" text,
	"remote_tag" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "photo_icon" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "photo_hash" text;--> statement-breakpoint
ALTER TABLE "account_photos" ADD CONSTRAINT "account_photos_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;