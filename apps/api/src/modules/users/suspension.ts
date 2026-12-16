import { ForbiddenException } from '@nestjs/common';

/** Fecha usada como "bloqueo permanente". */
export const PERMANENT_BLOCK = new Date('9999-12-31T00:00:00.000Z');

export function assertNotSuspended(user: { suspendedUntil?: Date | null }) {
  if (!user.suspendedUntil || user.suspendedUntil <= new Date()) return;
  throw new ForbiddenException(user.suspendedUntil >= PERMANENT_BLOCK
    ? 'Tu cuenta fue bloqueada por incumplir las normas de la comunidad.'
    : `Tu cuenta está suspendida hasta el ${user.suspendedUntil.toLocaleString('es-PE', { timeZone: 'America/Lima' })}`);
}
