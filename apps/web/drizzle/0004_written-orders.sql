CREATE TABLE "written_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pages" text NOT NULL,
	"written_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"order_id" uuid,
	"discarded_at" timestamp with time zone,
	"discarded_by" text
);
--> statement-breakpoint
ALTER TABLE "written_orders" ADD CONSTRAINT "written_orders_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "written_orders_order_idx" ON "written_orders" USING btree ("order_id");