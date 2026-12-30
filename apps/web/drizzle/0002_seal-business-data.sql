ALTER TABLE "box_types" ALTER COLUMN "image_url" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "box_types" ALTER COLUMN "contents" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "enquiries" ALTER COLUMN "name" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "order_links" ALTER COLUMN "name" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "paid_paise" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "unit_label" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "description" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "tags" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "image_url" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "price_note" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "ingredients" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "chocolate_content" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "box_types" ALTER COLUMN "price_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "box_types" ALTER COLUMN "contents" SET DATA TYPE text USING array_to_json("contents")::text;--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "total_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "tax_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "lines" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "items_total_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "delivery_fee_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "total_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "paid_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "amount_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "price250_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "price500_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "price1000_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "price300_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "price_each_paise" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "pieces_per250g" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "tags" SET DATA TYPE text USING array_to_json("tags")::text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "shelf_life_min_days" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "shelf_life_max_days" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "replies" ALTER COLUMN "keywords" SET DATA TYPE text USING array_to_json("keywords")::text;--> statement-breakpoint
ALTER TABLE "settings" ALTER COLUMN "data" SET DATA TYPE text;
