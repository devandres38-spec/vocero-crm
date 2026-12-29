CREATE TABLE "brain_quote_op" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"dispatch_id" text NOT NULL,
	"op_kind" text NOT NULL,
	"target_key" text NOT NULL,
	"status" text DEFAULT 'claimed' NOT NULL,
	"quote_id" text,
	"message_id" text,
	"claimed_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"contact_id" text,
	"conversation_id" text,
	"is_test" boolean DEFAULT false NOT NULL,
	"number" text NOT NULL,
	"sequence_number" integer NOT NULL,
	"public_token" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"origin" text DEFAULT 'operator' NOT NULL,
	"created_by_user_id" text,
	"currency" text NOT NULL,
	"title" text,
	"subtotal_cents" bigint DEFAULT 0 NOT NULL,
	"discount_cents" bigint DEFAULT 0 NOT NULL,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"valid_until" timestamp,
	"notes" text,
	"terms" text,
	"contact_name_snapshot" text NOT NULL,
	"contact_phone_snapshot" text,
	"issuer_name_snapshot" text NOT NULL,
	"issued_at" timestamp,
	"sent_at" timestamp,
	"viewed_at" timestamp,
	"responded_at" timestamp,
	"client_response_note" text,
	"cancelled_at" timestamp,
	"cancel_reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote_counter" (
	"organization_id" text NOT NULL,
	"scope" text DEFAULT 'live' NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "quote_counter_organization_id_scope_pk" PRIMARY KEY("organization_id","scope")
);
--> statement-breakpoint
CREATE TABLE "quote_item" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"quote_id" text NOT NULL,
	"catalog_item_id" text,
	"kind" text DEFAULT 'custom' NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price_cents" bigint NOT NULL,
	"line_total_cents" bigint NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brain_quote_op" ADD CONSTRAINT "brain_quote_op_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_quote_op" ADD CONSTRAINT "brain_quote_op_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_quote_op" ADD CONSTRAINT "brain_quote_op_dispatch_id_dispatch_id_fk" FOREIGN KEY ("dispatch_id") REFERENCES "public"."dispatch"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_quote_op" ADD CONSTRAINT "brain_quote_op_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_quote_op" ADD CONSTRAINT "brain_quote_op_message_id_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_counter" ADD CONSTRAINT "quote_counter_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item" ADD CONSTRAINT "quote_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item" ADD CONSTRAINT "quote_item_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item" ADD CONSTRAINT "quote_item_catalog_item_id_catalog_item_id_fk" FOREIGN KEY ("catalog_item_id") REFERENCES "public"."catalog_item"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bqo_org_dispatch_kind_target_uq" ON "brain_quote_op" USING btree ("organization_id","dispatch_id","op_kind","target_key");--> statement-breakpoint
CREATE INDEX "bqo_org_conv_kind_target_idx" ON "brain_quote_op" USING btree ("organization_id","conversation_id","op_kind","target_key","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quote_org_number_uq" ON "quote" USING btree ("organization_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "quote_public_token_uq" ON "quote" USING btree ("public_token");--> statement-breakpoint
CREATE INDEX "quote_org_test_status_created_idx" ON "quote" USING btree ("organization_id","is_test","status","created_at");--> statement-breakpoint
CREATE INDEX "quote_org_contact_created_idx" ON "quote" USING btree ("organization_id","contact_id","created_at");--> statement-breakpoint
CREATE INDEX "quote_item_org_quote_pos_idx" ON "quote_item" USING btree ("organization_id","quote_id","position");