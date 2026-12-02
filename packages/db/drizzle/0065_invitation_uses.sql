CREATE TABLE "invitation_uses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"invitation_id" uuid NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitations" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "max_uses" integer;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "uses" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "server_settings" ADD COLUMN "open_registration" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invitation_uses" ADD CONSTRAINT "invitation_uses_invitation_id_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_uses" ADD CONSTRAINT "invitation_uses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invitation_uses_invitation_id_idx" ON "invitation_uses" USING btree ("invitation_id");--> statement-breakpoint
-- これまでの招待は 1 回だけ使えるもの。使われた記録を invitation_uses へ移す。
UPDATE "invitations" SET "max_uses" = 1, "uses" = CASE WHEN "used_at" IS NULL THEN 0 ELSE 1 END;--> statement-breakpoint
INSERT INTO "invitation_uses" ("invitation_id", "user_id", "created_at") SELECT "id", "used_by", "used_at" FROM "invitations" WHERE "used_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_used_by_users_id_fk";
--> statement-breakpoint
ALTER TABLE "invitations" DROP COLUMN "used_at";--> statement-breakpoint
ALTER TABLE "invitations" DROP COLUMN "used_by";