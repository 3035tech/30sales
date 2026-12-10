import { drizzle } from 'drizzle-orm/node-postgres';
import * as authTables from './auth-schema';
import { accountPeople, accountSegments, accounts, assistantRuns, campaignDraftAudiences, campaignDrafts, campaignNoSendDates, externalRecords, googleCalendarConnections, googleOAuthStates, leadStatusHistory, leads, messageAttachments, opportunityAttachments, people } from './schema';
import { env } from '../config/env';
import { databaseConnectionString } from './connection-string';
import { createDatabasePool } from './connection-pool';
export const pool = createDatabasePool({ connectionString: databaseConnectionString(env.DATABASE_URL), max: env.DATABASE_POOL_MAX, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
export const database = drizzle(pool, { schema: { ...authTables, accountSegments, accounts, accountPeople, people, leads, leadStatusHistory, externalRecords, messageAttachments, opportunityAttachments, assistantRuns, campaignDrafts, campaignDraftAudiences, campaignNoSendDates, googleCalendarConnections, googleOAuthStates } });
