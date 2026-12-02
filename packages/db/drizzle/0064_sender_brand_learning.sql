-- 届いたメールから、なりすましの判定に使う組織を自動で足す: 証明書で確かめたロゴの持ち主 (sender_marks) と、覚えた組織 (sender_brand_learned)。
CREATE TABLE "sender_brand_learned" (
	"organization" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"names" jsonb NOT NULL,
	"domains" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sender_marks" (
	"domain" text PRIMARY KEY NOT NULL,
	"organization" text NOT NULL,
	"mark_type" text NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sender_brand_state" ADD COLUMN "learned_count" integer DEFAULT 0 NOT NULL;