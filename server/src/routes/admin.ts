// Admin moderation routes (/admin/*), composed from modular report/message and user/audit handlers.
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { signIn } from '../auth/sign-in.ts'
import type { Verify } from '../auth/verify.ts'
import type { RestLimitHooks } from '../moderation/rest-limits.ts'
import { registerReportAndMessageRoutes } from './admin/reports-routes.ts'
import { buildAdminGuards, LIST_PAGE, REPORT_PAGE, type EffectiveRole } from './admin/shared.ts'
import { registerUserAndAuditRoutes } from './admin/users-routes.ts'

export { LIST_PAGE, REPORT_PAGE, type EffectiveRole }

/**
 * Registers all /admin/* routes on `app`. Requires both `pool` (for row-locked transactions) and
 * `verify` (for Firebase/dev token verification).
 */
export function adminRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  db: NodePgDatabase,
  verify: Verify,
  limits: Pick<RestLimitHooks, 'admin'>,
  ownerUids: readonly string[],
) {
  const owners = new Set(ownerUids)
  const signedIn = signIn(app, verify)
  const { adminOnly, ownerOnly } = buildAdminGuards(app, db, signedIn, limits, owners)
  const ctx = { app, pool, db, owners, adminOnly, ownerOnly }
  registerReportAndMessageRoutes(ctx)
  registerUserAndAuditRoutes(ctx)
}
