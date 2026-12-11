import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, lt } from 'drizzle-orm';
import { database } from '../db';
import { googleCalendarConnections, googleOAuthStates, googleMeetLinks } from '../db/schema';

@Injectable()
export class GoogleCalendarRepository {
  async saveMeetLink(input: { organizationId: string; opportunityId: string; userId: string; spaceName: string; meetingUri: string }) {
    const [row] = await database.insert(googleMeetLinks).values({ organizationId: input.organizationId, opportunityId: input.opportunityId, createdByUserId: input.userId, spaceName: input.spaceName, meetingUri: input.meetingUri }).returning({ id: googleMeetLinks.id, meetingUri: googleMeetLinks.meetingUri, createdAt: googleMeetLinks.createdAt });
    return { ...row, createdAt: row.createdAt.toISOString() };
  }

  async taskMeetLink(organizationId: string, taskId: string) {
    const [row] = await database.select({ id: googleMeetLinks.id, taskId: googleMeetLinks.taskId, meetingUri: googleMeetLinks.meetingUri, createdAt: googleMeetLinks.createdAt })
      .from(googleMeetLinks).where(and(eq(googleMeetLinks.organizationId, organizationId), eq(googleMeetLinks.taskId, taskId))).limit(1);
    return row ? { ...row, createdAt: row.createdAt.toISOString() } : null;
  }

  async saveTaskMeetLink(input: { organizationId: string; taskId: string; userId: string; spaceName: string; meetingUri: string }) {
    const [row] = await database.insert(googleMeetLinks).values({ organizationId: input.organizationId, taskId: input.taskId, createdByUserId: input.userId, spaceName: input.spaceName, meetingUri: input.meetingUri }).onConflictDoNothing().returning({ id: googleMeetLinks.id, taskId: googleMeetLinks.taskId, meetingUri: googleMeetLinks.meetingUri, createdAt: googleMeetLinks.createdAt });
    if (row) return { row: { ...row, createdAt: row.createdAt.toISOString() }, created: true };
    const existing = await this.taskMeetLink(input.organizationId, input.taskId);
    return existing ? { row: existing, created: false } : null;
  }

  async scheduledMeetingByKey(organizationId: string, userId: string, idempotencyKey: string) {
    const [row] = await database.select({ id: googleMeetLinks.id, opportunityId: googleMeetLinks.opportunityId, meetingUri: googleMeetLinks.meetingUri, calendarEventId: googleMeetLinks.calendarEventId, scheduledStartAt: googleMeetLinks.scheduledStartAt, scheduledEndAt: googleMeetLinks.scheduledEndAt, timeZone: googleMeetLinks.timeZone, createdAt: googleMeetLinks.createdAt })
      .from(googleMeetLinks).where(and(eq(googleMeetLinks.organizationId, organizationId), eq(googleMeetLinks.createdByUserId, userId), eq(googleMeetLinks.idempotencyKey, idempotencyKey))).limit(1);
    return row ?? null;
  }

  async saveScheduledMeet(input: { organizationId: string; opportunityId: string; userId: string; spaceName: string; meetingUri: string; calendarEventId: string; scheduledStartAt: Date; scheduledEndAt: Date; timeZone: string; idempotencyKey: string }) {
    const [row] = await database.insert(googleMeetLinks).values({ organizationId: input.organizationId, opportunityId: input.opportunityId, createdByUserId: input.userId, spaceName: input.spaceName, meetingUri: input.meetingUri, calendarEventId: input.calendarEventId, scheduledStartAt: input.scheduledStartAt, scheduledEndAt: input.scheduledEndAt, timeZone: input.timeZone, idempotencyKey: input.idempotencyKey }).onConflictDoNothing({ target: [googleMeetLinks.organizationId, googleMeetLinks.createdByUserId, googleMeetLinks.idempotencyKey] }).returning({ id: googleMeetLinks.id, opportunityId: googleMeetLinks.opportunityId, meetingUri: googleMeetLinks.meetingUri, calendarEventId: googleMeetLinks.calendarEventId, scheduledStartAt: googleMeetLinks.scheduledStartAt, scheduledEndAt: googleMeetLinks.scheduledEndAt, timeZone: googleMeetLinks.timeZone, createdAt: googleMeetLinks.createdAt });
    return row ?? this.scheduledMeetingByKey(input.organizationId, input.userId, input.idempotencyKey);
  }

  async meetLinks(organizationId: string, opportunityId: string) {
    const rows = await database.select({ id: googleMeetLinks.id, meetingUri: googleMeetLinks.meetingUri, calendarEventId: googleMeetLinks.calendarEventId, scheduledStartAt: googleMeetLinks.scheduledStartAt, scheduledEndAt: googleMeetLinks.scheduledEndAt, timeZone: googleMeetLinks.timeZone, createdAt: googleMeetLinks.createdAt })
      .from(googleMeetLinks).where(and(eq(googleMeetLinks.organizationId, organizationId), eq(googleMeetLinks.opportunityId, opportunityId)))
      .orderBy(desc(googleMeetLinks.createdAt));
    return rows.map((row) => ({ ...row, scheduledStartAt: row.scheduledStartAt?.toISOString() ?? null, scheduledEndAt: row.scheduledEndAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString() }));
  }
  async status(organizationId: string, userId: string) {
    const [connection] = await database.select({ email: googleCalendarConnections.googleEmail, connectedAt: googleCalendarConnections.connectedAt, scopes: googleCalendarConnections.scopes })
      .from(googleCalendarConnections).where(and(eq(googleCalendarConnections.organizationId, organizationId), eq(googleCalendarConnections.userId, userId))).limit(1);
    return connection ?? null;
  }

  async addState(stateHash: string, organizationId: string, userId: string, expiresAt: Date): Promise<void> {
    await database.delete(googleOAuthStates).where(lt(googleOAuthStates.expiresAt, new Date()));
    await database.insert(googleOAuthStates).values({ stateHash, organizationId, userId, expiresAt });
  }

  async consumeState(stateHash: string, organizationId: string, userId: string) {
    const [state] = await database.delete(googleOAuthStates).where(and(eq(googleOAuthStates.stateHash, stateHash), eq(googleOAuthStates.organizationId, organizationId), eq(googleOAuthStates.userId, userId), gt(googleOAuthStates.expiresAt, new Date()))).returning({ stateHash: googleOAuthStates.stateHash });
    return state ?? null;
  }

  async saveConnection(input: { organizationId: string; userId: string; googleSubject: string; googleEmail: string; ciphertext: string; iv: string; authTag: string; scopes: string }) {
    const now = new Date();
    await database.insert(googleCalendarConnections).values({ ...input, refreshTokenCiphertext: input.ciphertext, refreshTokenIv: input.iv, refreshTokenAuthTag: input.authTag, connectedAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: [googleCalendarConnections.organizationId, googleCalendarConnections.userId], set: { googleSubject: input.googleSubject, googleEmail: input.googleEmail, refreshTokenCiphertext: input.ciphertext, refreshTokenIv: input.iv, refreshTokenAuthTag: input.authTag, scopes: input.scopes, updatedAt: now } });
  }

  async removeConnection(organizationId: string, userId: string) {
    const [connection] = await database.delete(googleCalendarConnections).where(and(eq(googleCalendarConnections.organizationId, organizationId), eq(googleCalendarConnections.userId, userId)))
      .returning({ ciphertext: googleCalendarConnections.refreshTokenCiphertext, iv: googleCalendarConnections.refreshTokenIv, authTag: googleCalendarConnections.refreshTokenAuthTag });
    return connection ?? null;
  }

  async connectionSecret(organizationId: string, userId: string) {
    const [connection] = await database.select({ ciphertext: googleCalendarConnections.refreshTokenCiphertext, iv: googleCalendarConnections.refreshTokenIv, authTag: googleCalendarConnections.refreshTokenAuthTag, scopes: googleCalendarConnections.scopes })
      .from(googleCalendarConnections).where(and(eq(googleCalendarConnections.organizationId, organizationId), eq(googleCalendarConnections.userId, userId))).limit(1);
    return connection ?? null;
  }
}
