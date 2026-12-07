import { Injectable } from '@nestjs/common';
import { and, count, eq, sql } from 'drizzle-orm';
import { database } from '../db';
import {
  auditEvents,
  campaignNationalHolidays,
  campaignNoSendDates,
  outboxEvents,
} from '../db/schema';
import { organization as authOrganization } from '../db/auth-schema';
import { AUDIT_ACTOR_TYPE } from '../auth/authorization.constants';
import {
  CAMPAIGN_NO_SEND_DATE_AUDIT,
  CAMPAIGN_NO_SEND_DATE_LIMITS,
  CAMPAIGN_OUTBOX_STATUS,
  CAMPAIGN_OUTREACH_EVENT,
} from './campaigns.constants';
import {
  CampaignNoSendDateDeleteRepositoryDto,
  CampaignNoSendDateDto,
  CampaignNoSendDateMutationRepositoryDto,
} from './campaigns.dto';

@Injectable()
export class CampaignHolidaysRepository {
  async listNoSendDates(
    organizationId: string,
  ): Promise<CampaignNoSendDateDto[]> {
    const [nationalRows, organizationRows] = await Promise.all([
      database
        .select({
          id: campaignNationalHolidays.id,
          date: campaignNationalHolidays.date,
          name: campaignNationalHolidays.name,
        })
        .from(campaignNationalHolidays)
        .where(eq(campaignNationalHolidays.countryCode, 'BR')),
      database
        .select({
          id: campaignNoSendDates.id,
          date: campaignNoSendDates.date,
          name: campaignNoSendDates.name,
        })
        .from(campaignNoSendDates)
        .where(eq(campaignNoSendDates.organizationId, organizationId)),
    ]);
    const nationalDates = new Set(nationalRows.map((row) => row.date));
    return [
      ...nationalRows.map(
        (row) =>
          new CampaignNoSendDateDto(row.id, row.date, row.name, 'national'),
      ),
      ...organizationRows
        .filter((row) => !nationalDates.has(row.date))
        .map(
          (row) =>
            new CampaignNoSendDateDto(
              row.id,
              row.date,
              row.name,
              'organization',
            ),
        ),
    ].sort(
      (left, right) =>
        left.date.localeCompare(right.date) ||
        left.scope.localeCompare(right.scope),
    );
  }

  async createNoSendDate(
    input: CampaignNoSendDateMutationRepositoryDto,
  ): Promise<CampaignNoSendDateDto | 'duplicate' | 'limit_reached'> {
    return database.transaction(async (transaction) => {
      const [organization] = await transaction
        .select({ id: authOrganization.id })
        .from(authOrganization)
        .where(eq(authOrganization.id, input.organizationId))
        .for('update')
        .limit(1);
      if (!organization) return 'limit_reached';
      const [nationalHoliday] = await transaction
        .select({ id: campaignNationalHolidays.id })
        .from(campaignNationalHolidays)
        .where(
          and(
            eq(campaignNationalHolidays.countryCode, 'BR'),
            eq(campaignNationalHolidays.date, input.input.date),
          ),
        )
        .limit(1);
      if (nationalHoliday) return 'duplicate';
      const [total] = await transaction
        .select({ value: count() })
        .from(campaignNoSendDates)
        .where(eq(campaignNoSendDates.organizationId, input.organizationId));
      if ((total?.value ?? 0) >= CAMPAIGN_NO_SEND_DATE_LIMITS.maxDates)
        return 'limit_reached';
      const [row] = await transaction
        .insert(campaignNoSendDates)
        .values({
          organizationId: input.organizationId,
          date: input.input.date,
          name: input.input.name,
          createdByUserId: input.actorUserId,
        })
        .onConflictDoNothing({
          target: [
            campaignNoSendDates.organizationId,
            campaignNoSendDates.date,
          ],
        })
        .returning({
          id: campaignNoSendDates.id,
          date: campaignNoSendDates.date,
          name: campaignNoSendDates.name,
        });
      if (!row) return 'duplicate';
      await transaction
        .insert(auditEvents)
        .values({
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          actorType: AUDIT_ACTOR_TYPE.user,
          action: CAMPAIGN_NO_SEND_DATE_AUDIT.created,
          entityType: CAMPAIGN_NO_SEND_DATE_AUDIT.entity,
          entityId: row.id,
          correlationId: input.correlationId,
          afterState: { date: row.date, name: row.name },
        });
      await transaction.update(outboxEvents)
        .set({ payload: sql`jsonb_set(${outboxEvents.payload}, '{forceReschedule}', 'true'::jsonb, true)` })
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
      return new CampaignNoSendDateDto(row.id, row.date, row.name);
    });
  }

  async importNationalHolidays(): Promise<CampaignNoSendDateDto[]> {
    const rows = await database
      .select({
        id: campaignNationalHolidays.id,
        date: campaignNationalHolidays.date,
        name: campaignNationalHolidays.name,
      })
      .from(campaignNationalHolidays)
      .where(eq(campaignNationalHolidays.countryCode, 'BR'))
      .orderBy(campaignNationalHolidays.date);
    return rows.map(
      (row) =>
        new CampaignNoSendDateDto(row.id, row.date, row.name, 'national'),
    );
  }

  async deleteNoSendDate(
    input: CampaignNoSendDateDeleteRepositoryDto,
  ): Promise<boolean> {
    return database.transaction(async (transaction) => {
      const [row] = await transaction
        .select()
        .from(campaignNoSendDates)
        .where(
          and(
            eq(campaignNoSendDates.id, input.id),
            eq(campaignNoSendDates.organizationId, input.organizationId),
          ),
        )
        .for('update')
        .limit(1);
      if (!row) return false;
      await transaction
        .delete(campaignNoSendDates)
        .where(
          and(
            eq(campaignNoSendDates.id, input.id),
            eq(campaignNoSendDates.organizationId, input.organizationId),
          ),
        );
      await transaction
        .insert(auditEvents)
        .values({
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          actorType: AUDIT_ACTOR_TYPE.user,
          action: CAMPAIGN_NO_SEND_DATE_AUDIT.deleted,
          entityType: CAMPAIGN_NO_SEND_DATE_AUDIT.entity,
          entityId: row.id,
          correlationId: input.correlationId,
          beforeState: { date: row.date, name: row.name },
        });
      await transaction.update(outboxEvents)
        .set({ payload: sql`jsonb_set(${outboxEvents.payload}, '{forceReschedule}', 'true'::jsonb, true)` })
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
      return true;
    });
  }
}
