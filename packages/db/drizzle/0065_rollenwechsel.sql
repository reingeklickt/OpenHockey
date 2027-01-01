ALTER TABLE "sessions" ADD COLUMN "switched_from" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_switched_from_sessions_id_fk" FOREIGN KEY ("switched_from") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_switched_from_idx" ON "sessions" USING btree ("switched_from");