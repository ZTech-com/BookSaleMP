import type { Prisma, Tx } from '@kb/db';

interface AuditEntry {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  reason?: string;
}

/** Har doim o'zgarishning o'zi bilan bitta tranzaksiyada chaqiriladi. */
export const audit = (tx: Tx, entry: AuditEntry) => tx.auditLog.create({ data: entry });

export async function listAudit(db: Tx, page: number, size: number, filter: { entity?: string; entityId?: string } = {}) {
  const [items, total] = await Promise.all([
    db.auditLog.findMany({
      where: filter,
      orderBy: { id: 'desc' },
      skip: page * size,
      take: size,
      include: { actor: { select: { firstName: true, lastName: true } } },
    }),
    db.auditLog.count({ where: filter }),
  ]);
  return { items, total };
}
