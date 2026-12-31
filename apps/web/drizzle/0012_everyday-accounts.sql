CREATE TABLE "repeat_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ledger_id" uuid NOT NULL,
	"from_ledger_id" uuid NOT NULL,
	"amount_paise" text NOT NULL,
	"note" text NOT NULL,
	"day_of_month" integer NOT NULL,
	"next_date" date NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "period" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "repeat_id" uuid;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "bill" text;--> statement-breakpoint
ALTER TABLE "repeat_expenses" ADD CONSTRAINT "repeat_expenses_ledger_id_ledgers_id_fk" FOREIGN KEY ("ledger_id") REFERENCES "public"."ledgers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repeat_expenses" ADD CONSTRAINT "repeat_expenses_from_ledger_id_ledgers_id_fk" FOREIGN KEY ("from_ledger_id") REFERENCES "public"."ledgers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_repeat_id_repeat_expenses_id_fk" FOREIGN KEY ("repeat_id") REFERENCES "public"."repeat_expenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vouchers_repeat_uq" ON "vouchers" USING btree ("repeat_id","period");