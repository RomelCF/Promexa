ALTER TABLE "products" ADD COLUMN "preparationTimeMinutes" INTEGER;

ALTER TABLE "orders"
ADD COLUMN "itemType" VARCHAR(20) NOT NULL DEFAULT 'product',
ADD COLUMN "deliveryMethod" VARCHAR(20) NOT NULL DEFAULT 'shipping',
ADD COLUMN "pickupAt" TIMESTAMP(3),
ADD COLUMN "deliveryAddress" VARCHAR(500),
ADD COLUMN "preparationTimeMinutes" INTEGER,
ADD COLUMN "routeDistanceKm" DOUBLE PRECISION,
ADD COLUMN "routeDurationMinutes" INTEGER,
ADD COLUMN "estimatedDeliveryAt" TIMESTAMP(3);
