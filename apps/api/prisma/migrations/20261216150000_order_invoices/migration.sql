-- Comprobante electrónico (FlowFacture) de cada pedido: datos que indica el comprador y resultado de la emisión.
ALTER TABLE "orders" ADD COLUMN "billingType" VARCHAR(10),
  ADD COLUMN "billingDocument" VARCHAR(11),
  ADD COLUMN "billingName" VARCHAR(200),
  ADD COLUMN "invoiceId" VARCHAR(100),
  ADD COLUMN "invoiceNumber" VARCHAR(30),
  ADD COLUMN "invoiceError" VARCHAR(300);
