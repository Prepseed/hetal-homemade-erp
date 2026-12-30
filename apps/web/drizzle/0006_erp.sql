CREATE TABLE "boms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"product_id" uuid,
	"pack_key" text,
	"output_qty" text NOT NULL,
	"lines" text NOT NULL,
	"other_costs" text NOT NULL,
	"notes" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"unit" text NOT NULL,
	"min_qty" text,
	"reorder_qty" text,
	"hsn" text DEFAULT '' NOT NULL,
	"gst_rate" real DEFAULT 0 NOT NULL,
	"supplier_id" uuid,
	"notes" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "production_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_no" text NOT NULL,
	"product_id" uuid NOT NULL,
	"status" text NOT NULL,
	"date" date NOT NULL,
	"planned_qty" text NOT NULL,
	"made_qty" text,
	"inputs" text NOT NULL,
	"other_costs" text NOT NULL,
	"material_cost_paise" text NOT NULL,
	"total_cost_paise" text NOT NULL,
	"expires_on" date,
	"notes" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_by" text,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_no" text NOT NULL,
	"supplier_id" uuid,
	"status" text NOT NULL,
	"order_date" date NOT NULL,
	"expected_date" date,
	"lines" text NOT NULL,
	"amount_paise" text NOT NULL,
	"tax_paise" text NOT NULL,
	"total_paise" text NOT NULL,
	"paid_paise" text NOT NULL,
	"bill_no" text NOT NULL,
	"bill_date" date,
	"notes" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"qty_in" text NOT NULL,
	"qty_left" text NOT NULL,
	"cost_paise" text NOT NULL,
	"cost_left_paise" text NOT NULL,
	"open" boolean DEFAULT true NOT NULL,
	"source" text NOT NULL,
	"ref_type" text DEFAULT '' NOT NULL,
	"ref_id" uuid,
	"ref_label" text DEFAULT '' NOT NULL,
	"expires_on" date,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"qty" text NOT NULL,
	"cost_paise" text NOT NULL,
	"reason" text NOT NULL,
	"ref_type" text DEFAULT '' NOT NULL,
	"ref_id" uuid,
	"ref_label" text DEFAULT '' NOT NULL,
	"note" text NOT NULL,
	"by_name" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount_paise" text NOT NULL,
	"reference" text NOT NULL,
	"paid_on" date NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"contact_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text NOT NULL,
	"address" text NOT NULL,
	"gstin" text NOT NULL,
	"state_code" text DEFAULT '' NOT NULL,
	"notes" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "kind" text DEFAULT 'person' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "company_name" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "state_code" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "type" text DEFAULT 'cash' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "channel" text DEFAULT 'order' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billing" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stock_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "gst_rate" real;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "hsn" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "min_stock_qty" text;--> statement-breakpoint
ALTER TABLE "boms" ADD CONSTRAINT "boms_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_runs" ADD CONSTRAINT "production_runs_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_lot_id_stock_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "boms_product_uq" ON "boms" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "boms_pack_uq" ON "boms" USING btree ("pack_key");--> statement-breakpoint
CREATE UNIQUE INDEX "materials_name_uq" ON "materials" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "production_runs_no_uq" ON "production_runs" USING btree ("run_no");--> statement-breakpoint
CREATE INDEX "production_runs_date_idx" ON "production_runs" USING btree ("date");--> statement-breakpoint
CREATE INDEX "production_runs_status_idx" ON "production_runs" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "purchases_no_uq" ON "purchases" USING btree ("purchase_no");--> statement-breakpoint
CREATE INDEX "purchases_date_idx" ON "purchases" USING btree ("order_date");--> statement-breakpoint
CREATE INDEX "purchases_status_idx" ON "purchases" USING btree ("status");--> statement-breakpoint
CREATE INDEX "stock_lots_item_idx" ON "stock_lots" USING btree ("kind","item_id","open");--> statement-breakpoint
CREATE INDEX "stock_lots_received_idx" ON "stock_lots" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "stock_moves_item_idx" ON "stock_moves" USING btree ("kind","item_id","at");--> statement-breakpoint
CREATE INDEX "stock_moves_ref_idx" ON "stock_moves" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE INDEX "stock_moves_at_idx" ON "stock_moves" USING btree ("at");--> statement-breakpoint
CREATE INDEX "supplier_payments_purchase_idx" ON "supplier_payments" USING btree ("purchase_id");--> statement-breakpoint
CREATE INDEX "supplier_payments_date_idx" ON "supplier_payments" USING btree ("paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_name_uq" ON "suppliers" USING btree ("name");