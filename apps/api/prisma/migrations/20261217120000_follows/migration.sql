-- Seguimientos en su propia tabla: una persona puede ser amiga y seguidora de otra, y los negocios pueden seguir.
CREATE TABLE "follows" (
    "id" TEXT NOT NULL,
    "followerId" TEXT NOT NULL,
    "followingId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follows_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "follows_followerId_followingId_key" ON "follows"("followerId", "followingId");
CREATE INDEX "follows_followingId_idx" ON "follows"("followingId");

ALTER TABLE "follows" ADD CONSTRAINT "follows_followerId_fkey" FOREIGN KEY ("followerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "follows" ADD CONSTRAINT "follows_followingId_fkey" FOREIGN KEY ("followingId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Los seguimientos existentes (persona -> negocio aceptado) pasan a la tabla nueva con el mismo id,
-- así las notificaciones NEW_FOLLOWER ya creadas siguen apuntando al mismo registro.
INSERT INTO "follows" ("id", "followerId", "followingId", "createdAt")
SELECT f."id", f."requesterId", f."addresseeId", f."createdAt"
FROM "friendships" f
JOIN "users" r ON r."id" = f."requesterId"
JOIN "users" a ON a."id" = f."addresseeId"
WHERE f."status" = 'ACCEPTED' AND r."profileType" = 'personal' AND a."profileType" = 'business';

-- En friendships quedan solo amistades entre personas; cualquier fila con un negocio era un seguimiento o un resto antiguo.
DELETE FROM "friendships" f
USING "users" r, "users" a
WHERE r."id" = f."requesterId" AND a."id" = f."addresseeId"
  AND (r."profileType" = 'business' OR a."profileType" = 'business');
