import { Injectable } from '@nestjs/common';
import { and, eq, gt, lt } from 'drizzle-orm';
import { database } from '../db';
import { googleCalendarConnections, googleOAuthStates } from '../db/schema';

@Injectable()
export class GoogleCalendarRepository {
  async status(organizationId: string, userId: string) {
    const [connection] = await database.select({ email: googleCalendarConnections.googleEmail, connectedAt: googleCalendarConnections.connectedAt })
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
    const [connection] = await database.select({ ciphertext: googleCalendarConnections.refreshTokenCiphertext, iv: googleCalendarConnections.refreshTokenIv, authTag: googleCalendarConnections.refreshTokenAuthTag })
      .from(googleCalendarConnections).where(and(eq(googleCalendarConnections.organizationId, organizationId), eq(googleCalendarConnections.userId, userId))).limit(1);
    return connection ?? null;
  }
}
