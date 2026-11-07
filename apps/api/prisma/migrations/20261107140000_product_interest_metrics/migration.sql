ALTER TABLE "product_views" ADD COLUMN "day" DATE;
UPDATE "product_views" SET "day" = ("firstViewedAt" AT TIME ZONE 'America/Lima')::date;
ALTER TABLE "product_views" ALTER COLUMN "day" SET NOT NULL;
ALTER TABLE "product_views" DROP CONSTRAINT "product_views_pkey";
ALTER TABLE "product_views" ADD CONSTRAINT "product_views_pkey" PRIMARY KEY ("productId", "viewerId", "day");
CREATE INDEX "product_views_day_idx" ON "product_views"("day");
CREATE TABLE "product_favorites" (
  "productId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_favorites_pkey" PRIMARY KEY ("productId", "userId")
);
CREATE INDEX "product_favorites_userId_idx" ON "product_favorites"("userId");
ALTER TABLE "product_favorites" ADD CONSTRAINT "product_favorites_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_favorites" ADD CONSTRAINT "product_favorites_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "messages_productId_recipientId_senderId_createdAt_idx" ON "messages"("productId", "recipientId", "senderId", "createdAt");
