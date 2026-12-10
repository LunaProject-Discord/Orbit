CREATE TABLE "notified_messages" (
	"user_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"notified_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notified_messages_user_id_message_id_pk" PRIMARY KEY("user_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "notified_messages" ADD CONSTRAINT "notified_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notified_messages_notified_at_idx" ON "notified_messages" USING btree ("notified_at");