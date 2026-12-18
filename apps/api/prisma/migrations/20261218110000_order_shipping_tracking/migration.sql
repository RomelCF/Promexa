-- Seguimiento de envíos: el negocio prepara y despacha, el cliente confirma la entrega
ALTER TYPE "OrderStatus" ADD VALUE 'PREPARING';
ALTER TYPE "OrderStatus" ADD VALUE 'SHIPPED';
ALTER TABLE "orders" ADD COLUMN "preparingAt" TIMESTAMP(3),
  ADD COLUMN "shippedAt" TIMESTAMP(3),
  ADD COLUMN "routeGeometry" JSONB;
