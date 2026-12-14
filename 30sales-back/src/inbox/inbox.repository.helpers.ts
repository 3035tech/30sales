import { sql } from 'drizzle-orm';
import { database } from '../db';
import { ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES } from '../auth/authorization.constants';
import { INBOX_DATABASE_UNIQUE_VIOLATION_CODE } from './inbox.constants';

export const conversationAssigneeRoleValues = sql.join(
  ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES.map((role) => sql`${role}`),
  sql`, `,
);
export type InboxTransaction = Parameters<Parameters<typeof database.transaction>[0]>[0];

export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; cause?: unknown };
  return candidate.code === INBOX_DATABASE_UNIQUE_VIOLATION_CODE || isUniqueViolation(candidate.cause);
}
