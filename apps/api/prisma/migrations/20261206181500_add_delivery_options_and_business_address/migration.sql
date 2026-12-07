ALTER TABLE "users" ADD COLUMN "businessAddress" VARCHAR(500);

ALTER TABLE "products"
ADD COLUMN "deliveryOptions" TEXT[] NOT NULL DEFAULT ARRAY['shipping']::TEXT[];
