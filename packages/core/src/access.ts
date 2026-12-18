import type { StaffRole, Tx, User } from '@kb/db';
import { AppError, notFound } from './errors.ts';

export const PERMISSIONS = [
  'shops.view', 'shops.review', 'shops.suspend', 'books.review', 'books.edit', 'orders.view', 'disputes.decide', 'delivery.edit', 'finance.edit', 'settings.edit', 'texts.edit', 'audit.view', 'marketing.edit', 'analytics.view', 'users.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PRESETS: Record<Exclude<StaffRole, 'SUPERADMIN'>, Permission[]> = {
  MODERATOR: ['shops.view', 'shops.review', 'books.review', 'books.edit'],
  SUPPORT: ['shops.view', 'orders.view', 'disputes.decide', 'users.manage'],
  FINANCE: ['shops.view', 'orders.view', 'finance.edit'],
  MARKETING: ['texts.edit', 'marketing.edit', 'analytics.view'],
};

export interface Access {
  user: User;
  role: StaffRole | null;
  isSuperadmin: boolean;
  isStaff: boolean;
  permissions: ReadonlySet<Permission>;
  /** Xodim roli bor, lekin boshqaruv logini kiritilmagan (admin-login.ts). */
  staffLocked?: boolean;
}

export async function loadAccess(db: Tx, userId: string): Promise<Access> {
  const user = await db.user.findUnique({ where: { id: userId }, include: { roles: true, permissions: true } });
  if (!user) throw new AppError('err.session', {}, 401);
  const { roles, permissions, ...plain } = user;
  const isSuperadmin = roles.some((r) => r.role === 'SUPERADMIN');
  const granted = new Set(permissions.map((p) => p.permission));
  return {
    user: plain,
    role: isSuperadmin ? 'SUPERADMIN' : (roles[0]?.role ?? null),
    isSuperadmin,
    isStaff: roles.length > 0,
    permissions: new Set(isSuperadmin ? PERMISSIONS : PERMISSIONS.filter((p) => roles.length > 0 && granted.has(p))),
  };
}

/** Huquqi yo'q odamga 404 qaytadi: u bunday bo'lim borligini ham bilmasin. */
export function requirePermission(access: Access, permission: Permission): void {
  if (!access.permissions.has(permission)) throw notFound();
}

export function requireSuperadmin(access: Access): void {
  if (!access.isSuperadmin) throw notFound();
}

/** Shu huquqqa ega barcha xodimlar, xabarnoma yuborish uchun. */
export async function staffWith(db: Tx, permission: Permission): Promise<string[]> {
  const users = await db.user.findMany({
    where: {
      OR: [
        { roles: { some: { role: 'SUPERADMIN' } } },
        { AND: [{ roles: { some: {} } }, { permissions: { some: { permission } } }] },
      ],
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}
