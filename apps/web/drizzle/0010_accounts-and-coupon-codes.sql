CREATE TABLE "account_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"nature" text NOT NULL,
	"parent_id" uuid,
	"code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "books" (
	"id" text PRIMARY KEY NOT NULL,
	"starts_on" date,
	"method_ledgers" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledgers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"group_id" uuid NOT NULL,
	"code" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opening_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"party_id" uuid NOT NULL,
	"amount_paise" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voucher_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"party_id" uuid NOT NULL,
	"amount_paise" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_no" text NOT NULL,
	"type" text NOT NULL,
	"date" date NOT NULL,
	"reference" text NOT NULL,
	"narration" text NOT NULL,
	"total_paise" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text
);
--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "ledgers" ADD CONSTRAINT "ledgers_group_id_account_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."account_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_lines" ADD CONSTRAINT "voucher_lines_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_groups_name_uq" ON "account_groups" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "account_groups_code_uq" ON "account_groups" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "ledgers_name_uq" ON "ledgers" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "ledgers_code_uq" ON "ledgers" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "opening_balances_party_uq" ON "opening_balances" USING btree ("kind","party_id");--> statement-breakpoint
CREATE INDEX "voucher_lines_voucher_idx" ON "voucher_lines" USING btree ("voucher_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vouchers_no_uq" ON "vouchers" USING btree ("voucher_no");--> statement-breakpoint
CREATE INDEX "vouchers_date_idx" ON "vouchers" USING btree ("date");