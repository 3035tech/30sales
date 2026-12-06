import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { Logger } from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { organization, twoFactor } from 'better-auth/plugins';
import * as authTables from '../db/auth-schema';
import { database } from '../db';
import { auditEvents, businessLineMembers, businessLines, platformInvitationBusinessLineAssignments } from '../db/schema';
import { access, roles } from './permissions';
import { sendInvitationEmail, sendPasswordResetEmail, sendVerificationEmail } from '../email/templates';
import { AuditRepository } from '../audit/audit.repository';
import { requestContext } from '../common/request-context';
import { PLATFORM_ROLE } from './authorization.constants';
import { authSecondaryStorage } from './auth-redis.service';
import { env } from '../config/env';
const auditRepository = new AuditRepository();
const authLogger = new Logger('Auth');
async function applyInvitationBusinessLineAssignment(invitationId: string, organizationId: string, memberId: string): Promise<void> {
 await database.transaction(async (transaction) => {
  const [assignment] = await transaction.select({ businessLineId: platformInvitationBusinessLineAssignments.businessLineId, createdByUserId: platformInvitationBusinessLineAssignments.createdByUserId })
   .from(platformInvitationBusinessLineAssignments)
   .innerJoin(authTables.invitation, and(eq(authTables.invitation.id, platformInvitationBusinessLineAssignments.invitationId), eq(authTables.invitation.organizationId, platformInvitationBusinessLineAssignments.organizationId)))
   .innerJoin(businessLines, and(eq(businessLines.id, platformInvitationBusinessLineAssignments.businessLineId), eq(businessLines.organizationId, platformInvitationBusinessLineAssignments.organizationId), eq(businessLines.status, 'active')))
   .where(and(eq(platformInvitationBusinessLineAssignments.invitationId, invitationId), eq(platformInvitationBusinessLineAssignments.organizationId, organizationId))).limit(1);
  if (!assignment) return;
  const [membership] = await transaction.insert(businessLineMembers).values({ organizationId, businessLineId: assignment.businessLineId, memberId, createdByUserId: assignment.createdByUserId }).onConflictDoNothing().returning({ memberId: businessLineMembers.memberId });
  if (membership) await transaction.insert(auditEvents).values({ organizationId, actorUserId: assignment.createdByUserId, actorType: 'user', action: 'business_line.member_assigned_from_invitation', entityType: 'invitation', entityId: invitationId, correlationId: requestContext.getStore()?.correlationId ?? null, afterState: { memberId, businessLineId: assignment.businessLineId } });
 });
}
export const auth = betterAuth({
 database: drizzleAdapter(database, { provider: 'pg', schema: { user: authTables.user, session: authTables.session, account: authTables.account, verification: authTables.verification, twoFactor: authTables.twoFactor, organization: authTables.organization, member: authTables.member, invitation: authTables.invitation }, schemaName: 'auth' }),
 ...(authSecondaryStorage ? { secondaryStorage: authSecondaryStorage, session: { storeSessionInDatabase: true } } : {}),
 user: { additionalFields: { platformRole: { type: 'string', required: false, input: false, defaultValue: PLATFORM_ROLE.user } } },
 secret: env.BETTER_AUTH_SECRET, baseURL: env.BETTER_AUTH_URL,
 trustedOrigins: [env.FRONTEND_URL],
 emailAndPassword: { enabled: true, autoSignIn: false, requireEmailVerification: true, revokeSessionsOnPasswordReset: true, sendResetPassword: async ({ user, url }) => { void sendPasswordResetEmail({ user, url }).catch(() => authLogger.error('Password reset email delivery failed')); } },
 emailVerification: { sendVerificationEmail: async ({ user, url }) => sendVerificationEmail({ user, url }), sendOnSignUp: true, autoSignInAfterVerification: true },
 plugins: [twoFactor({ issuer: '30Sales' }), organization({ allowUserToCreateOrganization: false, ac: access, roles, requireEmailVerificationOnInvitation: true, async sendInvitationEmail(data) { await sendInvitationEmail(data); }, organizationHooks: {
  afterCreateInvitation: async ({ invitation, inviter, organization }) => auditRepository.record({ organizationId: organization.id, actorUserId: inviter.id, action: 'invitation.created', entityType: 'invitation', entityId: invitation.id, correlationId: requestContext.getStore()?.correlationId ?? null, afterState: { role: invitation.role, status: invitation.status } }),
  afterAcceptInvitation: async ({ invitation, user, member, organization }) => {
   await applyInvitationBusinessLineAssignment(invitation.id, organization.id, member.id);
   await auditRepository.record({ organizationId: organization.id, actorUserId: user.id, action: 'invitation.accepted', entityType: 'invitation', entityId: invitation.id, correlationId: requestContext.getStore()?.correlationId ?? null, beforeState: { status: 'pending' }, afterState: { status: invitation.status, memberId: member.id, role: member.role } });
  },
  afterCancelInvitation: async ({ invitation, cancelledBy, organization }) => auditRepository.record({ organizationId: organization.id, actorUserId: cancelledBy.id, action: 'invitation.cancelled', entityType: 'invitation', entityId: invitation.id, correlationId: requestContext.getStore()?.correlationId ?? null, beforeState: { status: 'pending' }, afterState: { status: invitation.status } }),
 } })],
 databaseHooks: { user: { create: { before: async (user) => {
  const pending = await database.select({ id: authTables.invitation.id }).from(authTables.invitation).where(and(eq(authTables.invitation.email, user.email), eq(authTables.invitation.status, 'pending'), gt(authTables.invitation.expiresAt, new Date()))).limit(1);
  if (pending.length === 0) throw new APIError('FORBIDDEN', { message: 'An active organization invitation is required to create an account' });
  return { data: user };
 } } } },
 advanced: { database: { generateId: 'uuid' }, ipAddress: { ipAddressHeaders: ['x-forwarded-for'], trustedProxies: env.TRUSTED_PROXY_CIDRS } },
});
