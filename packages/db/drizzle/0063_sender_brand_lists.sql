-- なりすましの判定に使う組織の一覧: worker が取得した一覧と、保存済みのメールに当てはめ終えた一覧 (1 行だけ)。
CREATE TABLE "sender_brand_lists" (
	"url" text PRIMARY KEY NOT NULL,
	"brands" jsonb,
	"revision" integer,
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
CREATE TABLE "sender_brand_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"source" text NOT NULL,
	"revision" integer NOT NULL,
	"brand_count" integer NOT NULL,
	"applied_brands" jsonb NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sender_brand_state_single" CHECK ("sender_brand_state"."id" = 1)
);
