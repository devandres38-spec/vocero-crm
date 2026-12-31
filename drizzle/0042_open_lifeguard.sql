CREATE TABLE "brain_catalog_share" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"dispatch_id" text NOT NULL,
	"share_kind" text NOT NULL,
	"target_key" text NOT NULL,
	"status" text DEFAULT 'claimed' NOT NULL,
	"message_id" text,
	"claimed_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brain_catalog_share" ADD CONSTRAINT "brain_catalog_share_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_catalog_share" ADD CONSTRAINT "brain_catalog_share_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_catalog_share" ADD CONSTRAINT "brain_catalog_share_dispatch_id_dispatch_id_fk" FOREIGN KEY ("dispatch_id") REFERENCES "public"."dispatch"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_catalog_share" ADD CONSTRAINT "brain_catalog_share_message_id_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bcs_org_dispatch_kind_target_uq" ON "brain_catalog_share" USING btree ("organization_id","dispatch_id","share_kind","target_key");--> statement-breakpoint
CREATE INDEX "bcs_org_conv_kind_target_idx" ON "brain_catalog_share" USING btree ("organization_id","conversation_id","share_kind","target_key","created_at");