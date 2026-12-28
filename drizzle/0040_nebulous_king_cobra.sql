ALTER TABLE "oauth_client" ALTER COLUMN "organization_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "dispatch" ADD COLUMN "reply_message_id" text;--> statement-breakpoint
ALTER TABLE "dispatch" ADD COLUMN "reply_claimed_at" timestamp;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "primary_organization_id" text;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_primary_organization_id_organization_id_fk" FOREIGN KEY ("primary_organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invitation_org_status_idx" ON "invitation" USING btree ("organization_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "member_org_user_uq" ON "member" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX "member_user_idx" ON "member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");