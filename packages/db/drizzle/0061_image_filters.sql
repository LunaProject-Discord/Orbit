-- メール本文の外部の画像: フィルタリングリスト (全体で共有。worker が取得する) と、画像を常に表示する差出人 (利用者ごと)。
CREATE TABLE "image_allowed_senders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "image_filter_lists" (
	"url" text PRIMARY KEY NOT NULL,
	"content" text,
	"title" text,
	"rules" integer,
	"etag" text,
	"last_modified" text,
	"fetched_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"failing_since" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "image_allowed_senders" ADD CONSTRAINT "image_allowed_senders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "image_allowed_senders_value_idx" ON "image_allowed_senders" USING btree ("user_id","kind","value");