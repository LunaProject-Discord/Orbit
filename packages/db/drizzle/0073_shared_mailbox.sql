ALTER TABLE "accounts" ADD COLUMN "shared_parent_id" uuid;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "shared_sent_to" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_shared_parent_id_accounts_id_fk" FOREIGN KEY ("shared_parent_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_shared_parent_idx" ON "accounts" USING btree ("shared_parent_id");