import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { and, count, eq, inArray } from 'drizzle-orm';
import { member, organization, user } from '../src/db/auth-schema';
import { accounts, activities, auditEvents, businessLineMembers, businessLines, campaignDrafts, conversations, leadStatusHistory, leads, messageAttachments, messagingChannels, messages, opportunities, opportunityStageHistory, outboxEvents, people, pipelineStages, pipelines } from '../src/db/schema';
import { BusinessLineCreateCommandDto, BusinessLineMembersCommandDto, BusinessLineUpdateCommandDto, createBusinessLineSchema, updateBusinessLineSchema } from '../src/business-lines/business-lines.dto';
import { OpportunityRepositoryAssignOwnerDto, OpportunityRepositoryTransitionDto, transitionOpportunitySchema } from '../src/opportunities/opportunities.dto';
import { FunnelReportRepositoryQueryDto, funnelReportQuerySchema } from '../src/reports/reports.dto';
import { LeadRepositoryAccessDto, QualificationFactRecordDto, QualificationFactRepositoryDto, createQualificationFactSchema, listQualificationFactsSchema } from '../src/leads/leads.dto';
import { LEAD_QUALIFICATION_FACT_AUDIT_ACTION, LEAD_QUALIFICATION_FACT_KEY, LEAD_QUALIFICATION_FACT_RESULT, LEAD_QUALIFICATION_FACT_SOURCE, LEAD_QUALIFICATION_FACT_STATE } from '../src/leads/constants';
import { ConversationControlDto, ConversationMessagesQueryDto, ConversationReadDto, ConversationRepositoryListDto } from '../src/inbox/inbox.dto';
import { INBOX_COMMAND_RESULT } from '../src/inbox/inbox.constants';
import { CampaignPerformanceRepositoryDto } from '../src/campaigns/campaigns.dto';
import { CAMPAIGN_AUDIT, CAMPAIGN_ATTRIBUTABLE_DELIVERY_STATES, CAMPAIGN_DELIVERED_STATES, CAMPAIGN_MEETING_ACTIVITY_TYPE, CAMPAIGN_OUTBOX_STATUS, CAMPAIGN_OUTREACH_EVENT, CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX, CAMPAIGN_WON_OPPORTUNITY_STAGE } from '../src/campaigns/campaigns.constants';
import { ASSISTANT_MANUAL_ACTION } from '../src/agents/agents.constants';
import { platformAiUsageQuerySchema } from '../src/platform/platform.dto';
import { IncomingWhatsappMessageDto, InboundMediaDto } from '../src/webhooks/webhooks.dto';

const integrationDatabaseUrl = process.env.BUSINESS_LINES_TEST_DATABASE_URL;
const allowedTestDatabase = (() => {
  if (!integrationDatabaseUrl) return false;
  const parsed = new URL(integrationDatabaseUrl);
  return ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) && /test/i.test(parsed.pathname);
})();

if (integrationDatabaseUrl && !allowedTestDatabase) {
  throw new Error('BUSINESS_LINES_TEST_DATABASE_URL must point to a local database with "test" in its name.');
}

const integrationDescribe = allowedTestDatabase ? describe : describe.skip;
const TEST_AUTH_SECRET = 'business-line-tests-only-secret-value-123456';
const INBOX_HISTORY_FIXTURE_COUNT = 10_000;
const INBOX_HISTORY_INSERT_BATCH_SIZE = 500;
const INBOX_HISTORY_PAGE_SIZE = 100;
const INBOX_HISTORY_MAX_QUERY_DURATION_MS = 3_000;

integrationDescribe('BusinessLinesRepository isolation (PostgreSQL)', () => {
  let database: (typeof import('../src/db'))['database'];
  let pool: (typeof import('../src/db'))['pool'];
  let BusinessLinesRepository: typeof import('../src/business-lines/business-lines.repository').BusinessLinesRepository;
  let repository: InstanceType<typeof import('../src/business-lines/business-lines.repository').BusinessLinesRepository>;
  let channelsRepository: InstanceType<typeof import('../src/channels/channels.repository').ChannelsRepository>;
  let opportunitiesRepository: InstanceType<typeof import('../src/opportunities/opportunities.repository').OpportunitiesRepository>;
  let reportsRepository: InstanceType<typeof import('../src/reports/reports.repository').ReportsRepository>;
  let leadsRepository: InstanceType<typeof import('../src/leads/leads.repository').LeadsRepository>;
  let inboxRepository: InstanceType<typeof import('../src/inbox/inbox.repository').InboxRepository>;
  let inboxMessageRepository: InstanceType<typeof import('../src/inbox/inbox-message.repository').InboxMessageRepository>;
  let webhooksRepository: InstanceType<typeof import('../src/webhooks/webhooks.repository').WebhooksRepository>;
  let campaignsRepository: InstanceType<typeof import('../src/campaigns/campaigns.repository').CampaignsRepository>;
  let platformRepository: InstanceType<typeof import('../src/platform/platform.repository').PlatformRepository>;
  let organizationAId: string;
  let organizationBId: string;
  let ownerAId: string;
  let ownerBId: string;
  let memberAId: string;
  let memberBId: string;
  let closerA2Id: string;
  let lineA1Id: string;
  let lineA2Id: string;
  let lineBId: string;

  beforeAll(async () => {
    if (!integrationDatabaseUrl) throw new Error('A local integration database URL is required.');
    process.env.DATABASE_URL = integrationDatabaseUrl;
    process.env.BETTER_AUTH_SECRET = TEST_AUTH_SECRET;
    process.env.NODE_ENV = 'test';
    const databaseModule = jest.requireActual<typeof import('../src/db')>('../src/db');
    database = databaseModule.database;
    pool = databaseModule.pool;
    const repositoryModule = jest.requireActual<typeof import('../src/business-lines/business-lines.repository')>('../src/business-lines/business-lines.repository');
    BusinessLinesRepository = repositoryModule.BusinessLinesRepository;
    repository = new BusinessLinesRepository();
    const channelsRepositoryModule = jest.requireActual<typeof import('../src/channels/channels.repository')>('../src/channels/channels.repository');
    channelsRepository = new channelsRepositoryModule.ChannelsRepository();
    const opportunitiesRepositoryModule = jest.requireActual<typeof import('../src/opportunities/opportunities.repository')>('../src/opportunities/opportunities.repository');
    opportunitiesRepository = new opportunitiesRepositoryModule.OpportunitiesRepository();
    const reportsRepositoryModule = jest.requireActual<typeof import('../src/reports/reports.repository')>('../src/reports/reports.repository');
    reportsRepository = new reportsRepositoryModule.ReportsRepository();
    const leadsRepositoryModule = jest.requireActual<typeof import('../src/leads/leads.repository')>('../src/leads/leads.repository');
    leadsRepository = new leadsRepositoryModule.LeadsRepository();
    const inboxAccessRepoModule = jest.requireActual<typeof import('../src/inbox/inbox-conversation-access.repository')>('../src/inbox/inbox-conversation-access.repository');
    const inboxListRepoModule = jest.requireActual<typeof import('../src/inbox/inbox-conversation-list.repository')>('../src/inbox/inbox-conversation-list.repository');
    const inboxControlRepoModule = jest.requireActual<typeof import('../src/inbox/inbox-conversation-control.repository')>('../src/inbox/inbox-conversation-control.repository');
    const inboxContactRepoModule = jest.requireActual<typeof import('../src/inbox/inbox-conversation-contact.repository')>('../src/inbox/inbox-conversation-contact.repository');
    const inboxTagSyncRepoModule = jest.requireActual<typeof import('../src/inbox/inbox-conversation-tag-sync.repository')>('../src/inbox/inbox-conversation-tag-sync.repository');
    const inboxMediaRepoModule = jest.requireActual<typeof import('../src/inbox/inbox-conversation-media.repository')>('../src/inbox/inbox-conversation-media.repository');
    const inboxGroupRepoModule = jest.requireActual<typeof import('../src/inbox/inbox-conversation-group.repository')>('../src/inbox/inbox-conversation-group.repository');
    const inboxRepositoryModule = jest.requireActual<typeof import('../src/inbox/inbox.repository')>('../src/inbox/inbox.repository');
    const accessRepo = new inboxAccessRepoModule.InboxConversationAccessRepository();
    inboxRepository = new inboxRepositoryModule.InboxRepository(
      accessRepo,
      new inboxListRepoModule.InboxConversationListRepository(accessRepo),
      new inboxControlRepoModule.InboxConversationControlRepository(accessRepo),
      new inboxContactRepoModule.InboxConversationContactRepository(accessRepo),
      new inboxTagSyncRepoModule.InboxConversationTagSyncRepository(accessRepo),
      new inboxMediaRepoModule.InboxConversationMediaRepository(accessRepo),
      new inboxGroupRepoModule.InboxConversationGroupRepository(accessRepo),
    );
    const inboxMessageRepositoryModule = jest.requireActual<typeof import('../src/inbox/inbox-message.repository')>('../src/inbox/inbox-message.repository');
    inboxMessageRepository = new inboxMessageRepositoryModule.InboxMessageRepository(inboxRepository);
    const webhooksRepositoryModule = jest.requireActual<typeof import('../src/webhooks/webhooks.repository')>('../src/webhooks/webhooks.repository');
    webhooksRepository = new webhooksRepositoryModule.WebhooksRepository();
    const campaignsRepositoryModule = jest.requireActual<typeof import('../src/campaigns/campaigns.repository')>('../src/campaigns/campaigns.repository');
    campaignsRepository = new campaignsRepositoryModule.CampaignsRepository();
    const platformRepositoryModule = jest.requireActual<typeof import('../src/platform/platform.repository')>('../src/platform/platform.repository');
    platformRepository = new platformRepositoryModule.PlatformRepository();
  });

  beforeEach(async () => {
    organizationAId = randomUUID();
    organizationBId = randomUUID();
    ownerAId = randomUUID();
    memberAId = randomUUID();
    memberBId = randomUUID();
    closerA2Id = randomUUID();
    ownerBId = randomUUID();
    const ownerAMembershipId = randomUUID();
    const memberAMembershipId = randomUUID();
    const memberBMembershipId = randomUUID();
    const closerA2MembershipId = randomUUID();
    const ownerBMembershipId = randomUUID();
    const createdAt = new Date();

    await database.insert(organization).values([
      { id: organizationAId, name: 'Test Company A', slug: `test-a-${organizationAId.slice(0, 8)}`, createdAt },
      { id: organizationBId, name: 'Test Company B', slug: `test-b-${organizationBId.slice(0, 8)}`, createdAt },
    ]);
    await database.insert(user).values([
      { id: ownerAId, name: 'Owner A', email: `owner-a-${ownerAId}@example.test`, emailVerified: true },
      { id: memberAId, name: 'Member A', email: `member-a-${memberAId}@example.test`, emailVerified: true },
      { id: memberBId, name: 'Member B', email: `member-b-${memberBId}@example.test`, emailVerified: true },
      { id: closerA2Id, name: 'Closer A2', email: `closer-a2-${closerA2Id}@example.test`, emailVerified: true },
      { id: ownerBId, name: 'Owner B', email: `owner-b-${ownerBId}@example.test`, emailVerified: true },
    ]);
    await database.insert(member).values([
      { id: ownerAMembershipId, organizationId: organizationAId, userId: ownerAId, role: 'owner', createdAt },
      { id: memberAMembershipId, organizationId: organizationAId, userId: memberAId, role: 'sdr', createdAt },
      { id: memberBMembershipId, organizationId: organizationBId, userId: memberBId, role: 'sdr', createdAt },
      { id: ownerBMembershipId, organizationId: organizationBId, userId: ownerBId, role: 'owner', createdAt },
      { id: closerA2MembershipId, organizationId: organizationAId, userId: closerA2Id, role: 'closer', createdAt },
    ]);

    const lineA1 = await createLine(organizationAId, ownerAId, 'Sales Alpha');
    const lineA2 = await createLine(organizationAId, ownerAId, 'Sales Beta');
    const lineB = await createLine(organizationBId, ownerBId, 'Sales Gamma');
    lineA1Id = lineA1.id;
    lineA2Id = lineA2.id;
    lineBId = lineB.id;

    const assigned = await repository.setMembers(new BusinessLineMembersCommandDto(organizationAId, ownerAId, lineA1Id, [ownerAId, memberAId], null));
    if (typeof assigned === 'string') throw new Error(`Could not assign fixture members: ${assigned}`);
    const assignedToSecondLine = await repository.setMembers(new BusinessLineMembersCommandDto(organizationAId, ownerAId, lineA2Id, [ownerAId, closerA2Id], null));
    if (typeof assignedToSecondLine === 'string') throw new Error(`Could not assign fixture members: ${assignedToSecondLine}`);
    await database.insert(messagingChannels).values([
      { organizationId: organizationAId, businessLineId: lineA1Id, provider: 'evolution', displayName: 'Channel Alpha', phoneNumber: '+5511999990001', providerChannelId: `alpha-${organizationAId.slice(0, 8)}` },
      { organizationId: organizationAId, businessLineId: lineA2Id, provider: 'evolution', displayName: 'Channel Beta', phoneNumber: '+5511999990002', providerChannelId: `beta-${organizationAId.slice(0, 8)}` },
      { organizationId: organizationBId, businessLineId: lineBId, provider: 'evolution', displayName: 'Channel Gamma', phoneNumber: '+5511999990003', providerChannelId: `gamma-${organizationBId.slice(0, 8)}` },
    ]);
  });

  afterEach(async () => {
    if (!database) return;
    await database.delete(organization).where(eq(organization.id, organizationAId));
    await database.delete(organization).where(eq(organization.id, organizationBId));
    await database.delete(user).where(eq(user.id, ownerAId));
    await database.delete(user).where(eq(user.id, ownerBId));
    await database.delete(user).where(eq(user.id, memberAId));
    await database.delete(user).where(eq(user.id, memberBId));
    await database.delete(user).where(eq(user.id, closerA2Id));
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it('returns only active lines assigned to a regular member in the same organization', async () => {
    const result = await repository.list(organizationAId, memberAId, false);

    expect(result.data.map(({ id }) => id)).toEqual([lineA1Id]);
    expect(result.data.some(({ id }) => id === lineA2Id || id === lineBId)).toBe(false);
  });

  it('lets a manager see every line in the active organization and never another organization', async () => {
    const result = await repository.list(organizationAId, ownerAId, true);

    expect(new Set(result.data.map(({ id }) => id))).toEqual(new Set([lineA1Id, lineA2Id]));
    expect(result.data.some(({ id }) => id === lineBId)).toBe(false);
  });

  it('hides another tenant line on direct update and membership commands', async () => {
    const update = await repository.update(new BusinessLineUpdateCommandDto(
      organizationAId,
      ownerAId,
      lineBId,
      updateBusinessLineSchema.parse({ name: 'Cross tenant change' }),
      null,
    ));
    const membership = await repository.setMembers(new BusinessLineMembersCommandDto(organizationAId, ownerAId, lineBId, [memberAId], null));

    expect(update).toBe('not_found');
    expect(membership).toBe('not_found');
  });

  it('rejects a user from another tenant when assigning a line team', async () => {
    const result = await repository.setMembers(new BusinessLineMembersCommandDto(organizationAId, ownerAId, lineA1Id, [memberBId], null));

    expect(result).toBe('invalid_members');
    const members = await repository.listMembers(organizationAId, lineA1Id);
    expect(members?.data.map(({ userId }) => userId).sort()).toEqual([ownerAId, memberAId].sort());
  });

  it('stores qualification facts append-only, audits them, and blocks cross-tenant access', async () => {
    const accountId = randomUUID();
    const personId = randomUUID();
    const leadId = randomUUID();
    await database.insert(accounts).values({ id: accountId, organizationId: organizationAId, name: 'Qualification account' });
    await database.insert(people).values({ id: personId, organizationId: organizationAId, name: 'Qualification contact' });
    await database.insert(leads).values({ id: leadId, organizationId: organizationAId, businessLineId: lineA1Id, accountId, personId, createdByUserId: ownerAId });

    const access = new LeadRepositoryAccessDto(organizationAId, ownerAId, true, false);
    const firstFact = createQualificationFactSchema.parse({
      factKey: LEAD_QUALIFICATION_FACT_KEY.need,
      value: 'Automate the sales process',
      state: LEAD_QUALIFICATION_FACT_STATE.confirmed,
      source: LEAD_QUALIFICATION_FACT_SOURCE.manual,
      evidence: 'The prospect confirmed this goal.',
    });
    const secondFact = createQualificationFactSchema.parse({
      factKey: LEAD_QUALIFICATION_FACT_KEY.need,
      value: 'Automate the sales process',
      state: LEAD_QUALIFICATION_FACT_STATE.conflict,
      source: LEAD_QUALIFICATION_FACT_SOURCE.manual,
      evidence: 'A later review found conflicting requirements.',
    });
    const first = await leadsRepository.createQualificationFact(new QualificationFactRepositoryDto(organizationAId, leadId, ownerAId, access, firstFact, randomUUID()));
    const second = await leadsRepository.createQualificationFact(new QualificationFactRepositoryDto(organizationAId, leadId, ownerAId, access, secondFact, randomUUID()));

    expect(first).toMatchObject({ factKey: LEAD_QUALIFICATION_FACT_KEY.need, state: LEAD_QUALIFICATION_FACT_STATE.confirmed });
    expect(second).toMatchObject({ factKey: LEAD_QUALIFICATION_FACT_KEY.need, state: LEAD_QUALIFICATION_FACT_STATE.conflict });
    expect((second as QualificationFactRecordDto).id).not.toBe((first as QualificationFactRecordDto).id);

    const page = await leadsRepository.listQualificationFacts(new QualificationFactRepositoryDto(
      organizationAId,
      leadId,
      ownerAId,
      access,
      undefined,
      null,
      listQualificationFactsSchema.parse({}),
    ));
    const otherTenantAccess = new LeadRepositoryAccessDto(organizationBId, ownerBId, true, false);
    const crossTenantFact = await leadsRepository.createQualificationFact(new QualificationFactRepositoryDto(
      organizationBId,
      leadId,
      ownerBId,
      otherTenantAccess,
      firstFact,
      randomUUID(),
    ));
    const crossTenantPage = await leadsRepository.listQualificationFacts(new QualificationFactRepositoryDto(
      organizationBId,
      leadId,
      ownerBId,
      otherTenantAccess,
      undefined,
      null,
      listQualificationFactsSchema.parse({}),
    ));
    const auditRows = await database.select({ id: auditEvents.id }).from(auditEvents)
      .where(and(eq(auditEvents.organizationId, organizationAId), eq(auditEvents.entityId, leadId), eq(auditEvents.action, LEAD_QUALIFICATION_FACT_AUDIT_ACTION)));

    expect(page.data).toHaveLength(2);
    expect(page.pagination.total).toBe(2);
    expect(crossTenantFact).toBe(LEAD_QUALIFICATION_FACT_RESULT.leadNotFound);
    expect(crossTenantPage.data).toHaveLength(0);
    expect(auditRows).toHaveLength(2);
  });

  it('reconciles Evolution media echoes only within the matching tenant and deduplicates retries', async () => {
    const channelRows = await database.select({ id: messagingChannels.id, organizationId: messagingChannels.organizationId })
      .from(messagingChannels).where(eq(messagingChannels.provider, 'evolution'));
    const channelA = channelRows.find(({ organizationId }) => organizationId === organizationAId);
    const channelB = channelRows.find(({ organizationId }) => organizationId === organizationBId);
    if (!channelA || !channelB) throw new Error('Evolution channels were not created for the integration fixtures.');

    const occurredAt = new Date();
    const conversationAId = randomUUID();
    const conversationBId = randomUUID();
    const messageAId = randomUUID();
    const messageBId = randomUUID();
    const sharedExternalConversationId = 'tenant-scoped-group-fixture';
    const sharedBody = 'Group image fixture';
    await database.insert(conversations).values([
      { id: conversationAId, organizationId: organizationAId, provider: 'evolution', externalConversationId: sharedExternalConversationId, channelId: channelA.id, conversationType: 'group', status: 'open', automationMode: 'human', lastMessageAt: occurredAt },
      { id: conversationBId, organizationId: organizationBId, provider: 'evolution', externalConversationId: sharedExternalConversationId, channelId: channelB.id, conversationType: 'group', status: 'open', automationMode: 'human', lastMessageAt: occurredAt },
    ]);
    await database.insert(messages).values([
      { id: messageAId, organizationId: organizationAId, conversationId: conversationAId, direction: 'outbound', actorType: 'user', actorUserId: ownerAId, bodyText: sharedBody, deliveryState: 'requested', occurredAt },
      { id: messageBId, organizationId: organizationBId, conversationId: conversationBId, direction: 'outbound', actorType: 'user', actorUserId: ownerBId, bodyText: sharedBody, deliveryState: 'requested', occurredAt },
    ]);
    await database.insert(messageAttachments).values([
      { organizationId: organizationAId, messageId: messageAId, channelId: channelA.id, provider: 'evolution', mediaType: 'image', sourceCiphertext: 'fixture-ciphertext', sourceIv: 'fixture-iv', sourceAuthTag: 'fixture-tag', mimeType: 'image/jpeg', fileName: 'fixture.jpg' },
      { organizationId: organizationBId, messageId: messageBId, channelId: channelB.id, provider: 'evolution', mediaType: 'image', sourceCiphertext: 'fixture-ciphertext', sourceIv: 'fixture-iv', sourceAuthTag: 'fixture-tag', mimeType: 'image/jpeg', fileName: 'fixture.jpg' },
    ]);

    const echo = new IncomingWhatsappMessageDto(
      organizationAId, channelA.id, 'evolution', 'shared-external-message-fixture', sharedExternalConversationId,
      null, null, null, 'image', null, sharedBody, occurredAt, 'fixture-payload-hash',
      new InboundMediaDto('image', null, 'fixture-ciphertext', 'fixture-iv', 'fixture-tag', 'image/jpeg', 'fixture.jpg', null, null),
      null, 'group', 'Fixture group', 'provider-group-fixture', true,
    );

    await expect(webhooksRepository.recordEvolutionOutgoingMessage(echo)).resolves.toBe('created');
    await expect(webhooksRepository.recordEvolutionOutgoingMessage(echo)).resolves.toBe('duplicate');
    const storedMessages = await database.select({ organizationId: messages.organizationId, externalMessageId: messages.externalMessageId, deliveryState: messages.deliveryState })
      .from(messages).where(inArray(messages.id, [messageAId, messageBId]));

    expect(storedMessages).toEqual(expect.arrayContaining([
      expect.objectContaining({ organizationId: organizationAId, externalMessageId: 'shared-external-message-fixture', deliveryState: 'accepted' }),
      expect.objectContaining({ organizationId: organizationBId, externalMessageId: null, deliveryState: 'requested' }),
    ]));
  });

  it('loads a stable 100-message history page from a 10,000-message conversation', async () => {
    const [channel] = await database.select({ id: messagingChannels.id }).from(messagingChannels)
      .where(and(eq(messagingChannels.organizationId, organizationAId), eq(messagingChannels.businessLineId, lineA1Id))).limit(1);
    if (!channel) throw new Error('The history fixture channel was not created.');
    const conversationId = randomUUID();
    const baseTime = new Date();
    await database.insert(conversations).values({
      id: conversationId, organizationId: organizationAId, provider: 'evolution',
      externalConversationId: `${channel.id}:history-volume-fixture`, channelId: channel.id,
      status: 'open', automationMode: 'human', lastMessageAt: baseTime,
    });

    for (let offset = 0; offset < INBOX_HISTORY_FIXTURE_COUNT; offset += INBOX_HISTORY_INSERT_BATCH_SIZE) {
      const rows = Array.from({ length: Math.min(INBOX_HISTORY_INSERT_BATCH_SIZE, INBOX_HISTORY_FIXTURE_COUNT - offset) }, (_, index) => {
        const sequence = offset + index;
        return {
          organizationId: organizationAId, conversationId, direction: 'inbound' as const, actorType: 'contact' as const,
          bodyText: `History fixture ${sequence}`, deliveryState: 'received' as const,
          occurredAt: new Date(baseTime.getTime() + sequence),
        };
      });
      await database.insert(messages).values(rows);
    }

    const startedAt = performance.now();
    const page = await inboxMessageRepository.listMessages(new ConversationMessagesQueryDto(
      organizationAId, conversationId, ownerAId, INBOX_HISTORY_PAGE_SIZE, 0, '', false,
    ));
    const elapsedMs = performance.now() - startedAt;

    expect(page).toHaveLength(INBOX_HISTORY_PAGE_SIZE);
    expect(page?.[0]?.bodyText).toBe(`History fixture ${INBOX_HISTORY_FIXTURE_COUNT - INBOX_HISTORY_PAGE_SIZE}`);
    expect(page?.at(-1)?.bodyText).toBe(`History fixture ${INBOX_HISTORY_FIXTURE_COUNT - 1}`);
    expect(elapsedMs).toBeLessThan(INBOX_HISTORY_MAX_QUERY_DURATION_MS);
  }, INBOX_HISTORY_MAX_QUERY_DURATION_MS * 10);

  it('denies an Inbox command when line membership is revoked after its access check', async () => {
    const conversationId = randomUUID();
    const [channel] = await database.select({ id: messagingChannels.id }).from(messagingChannels)
      .where(and(eq(messagingChannels.organizationId, organizationAId), eq(messagingChannels.businessLineId, lineA1Id))).limit(1);
    if (!channel) throw new Error('The active line channel fixture is missing.');
    const [actorMembership] = await database.select({ id: member.id }).from(member)
      .where(and(eq(member.organizationId, organizationAId), eq(member.userId, memberAId))).limit(1);
    if (!actorMembership) throw new Error('The active organization membership fixture is missing.');
    await database.insert(conversations).values({
      id: conversationId,
      organizationId: organizationAId,
      provider: 'evolution',
      externalConversationId: `revocation-${conversationId}`,
      channelId: channel.id,
    });

    await expect(inboxRepository.canAccessConversationLine(organizationAId, conversationId, memberAId)).resolves.toBe(true);
    await database.delete(businessLineMembers).where(and(
      eq(businessLineMembers.organizationId, organizationAId),
      eq(businessLineMembers.businessLineId, lineA1Id),
      eq(businessLineMembers.memberId, actorMembership.id),
    ));

    const claimResult = await inboxRepository.claim(new ConversationControlDto(organizationAId, conversationId, memberAId, randomUUID()));
    expect(claimResult).toBe(INBOX_COMMAND_RESULT.notFound);
    const [conversation] = await database.select({ ownerUserId: conversations.ownerUserId }).from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationAId))).limit(1);
    expect(conversation?.ownerUserId).toBeNull();
  });

  it('allows a validated platform context to claim and mark read only inside the selected organization', async () => {
    const conversationId = randomUUID();
    const messageId = randomUUID();
    const [channel] = await database.select({ id: messagingChannels.id }).from(messagingChannels)
      .where(and(eq(messagingChannels.organizationId, organizationAId), eq(messagingChannels.businessLineId, lineA1Id))).limit(1);
    if (!channel) throw new Error('The active line channel fixture is missing.');
    await database.insert(conversations).values({
      id: conversationId,
      organizationId: organizationAId,
      provider: 'evolution',
      externalConversationId: `platform-context-${conversationId}`,
      channelId: channel.id,
    });
    await database.insert(messages).values({
      id: messageId,
      organizationId: organizationAId,
      conversationId,
      direction: 'inbound',
      actorType: 'contact',
      bodyText: 'Can you help?',
      occurredAt: new Date(),
    });

    const claim = await inboxRepository.claim(new ConversationControlDto(organizationAId, conversationId, ownerBId, randomUUID(), true));
    const read = await inboxMessageRepository.markRead(new ConversationReadDto(organizationAId, conversationId, ownerBId, messageId, randomUUID(), true));
    const crossOrganizationClaim = await inboxRepository.claim(new ConversationControlDto(organizationBId, conversationId, ownerBId, randomUUID(), true));

    expect(claim).toMatchObject({ id: conversationId, ownerUserId: ownerBId, automationMode: 'human' });
    expect(read).toMatchObject({ conversationId, lastReadAt: expect.any(String) });
    expect(crossOrganizationClaim).toBe(INBOX_COMMAND_RESULT.notFound);
  });

  it('keeps read and unread cursors aligned with the visible timeline order', async () => {
    const conversationId = randomUUID();
    const earlierVisibleMessageId = randomUUID();
    const latestVisibleMessageId = randomUUID();
    const [channel] = await database.select({ id: messagingChannels.id }).from(messagingChannels)
      .where(and(eq(messagingChannels.organizationId, organizationAId), eq(messagingChannels.businessLineId, lineA1Id))).limit(1);
    if (!channel) throw new Error('The active line channel fixture is missing.');
    await database.insert(conversations).values({
      id: conversationId,
      organizationId: organizationAId,
      provider: 'evolution',
      externalConversationId: `read-order-${conversationId}`,
      channelId: channel.id,
    });
    await database.insert(messages).values([
      {
        id: earlierVisibleMessageId,
        organizationId: organizationAId,
        conversationId,
        direction: 'inbound',
        actorType: 'contact',
        bodyText: 'Earlier in the visible history',
        occurredAt: new Date('2026-11-29T10:00:00.000Z'),
        createdAt: new Date('2026-11-29T10:05:00.000Z'),
      },
      {
        id: latestVisibleMessageId,
        organizationId: organizationAId,
        conversationId,
        direction: 'inbound',
        actorType: 'contact',
        bodyText: 'Latest visible message',
        occurredAt: new Date('2026-11-29T10:10:00.000Z'),
        createdAt: new Date('2026-11-29T10:01:00.000Z'),
      },
    ]);

    const visibleRead = await inboxMessageRepository.markRead(new ConversationReadDto(organizationAId, conversationId, ownerAId, latestVisibleMessageId));
    expect(visibleRead).toMatchObject({ conversationId, lastReadAt: '2026-11-29T10:10:00.000Z' });
    const unreadAfterVisibleCursor = await inboxRepository.list(new ConversationRepositoryListDto(organizationAId, ownerAId, true, { conversationId, unreadOnly: true, mineOnly: false, awaitingHumanReplyOnly: false, archivedOnly: false, sort: 'priority', limit: 25, offset: 0 }));
    expect(unreadAfterVisibleCursor.pagination.total).toBe(0);

    const newestMessageId = randomUUID();
    const newestMessageAt = new Date('2026-11-29T10:20:00.000Z');
    await database.insert(messages).values({
      id: newestMessageId,
      organizationId: organizationAId,
      conversationId,
      direction: 'inbound',
      actorType: 'contact',
      bodyText: 'Newest visible message arrived out of order',
      occurredAt: newestMessageAt,
      createdAt: new Date('2026-11-29T10:03:00.000Z'),
    });
    const latestRead = await inboxMessageRepository.markRead(new ConversationReadDto(organizationAId, conversationId, ownerAId, null));
    expect(latestRead).toMatchObject({ conversationId, lastReadAt: newestMessageAt.toISOString() });
    const unreadAfterLatestCursor = await inboxRepository.list(new ConversationRepositoryListDto(organizationAId, ownerAId, true, { conversationId, unreadOnly: true, mineOnly: false, awaitingHumanReplyOnly: false, archivedOnly: false, sort: 'priority', limit: 25, offset: 0 }));

    expect(unreadAfterLatestCursor.pagination.total).toBe(0);
  });

  it('does not attribute a meeting on a pre-existing opportunity to an outbound campaign', async () => {
    const campaignId = randomUUID();
    const opportunityId = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Pre-existing campaign opportunity');
    const [opportunity] = await database.select({ leadId: opportunities.leadId, accountId: opportunities.accountId, primaryPersonId: opportunities.primaryPersonId }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityId))).limit(1);
    const [channel] = await database.select({ id: messagingChannels.id }).from(messagingChannels)
      .where(and(eq(messagingChannels.organizationId, organizationAId), eq(messagingChannels.businessLineId, lineA1Id))).limit(1);
    if (!opportunity || !channel) throw new Error('The campaign attribution fixtures are missing.');
    const sentAt = new Date('2025-01-02T12:00:00.000Z');
    await database.update(opportunities).set({ createdAt: new Date('2025-01-01T12:00:00.000Z'), stage: CAMPAIGN_WON_OPPORTUNITY_STAGE })
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityId)));
    await database.insert(campaignDrafts).values({
      id: campaignId,
      organizationId: organizationAId,
      channelId: channel.id,
      name: 'Campaign attribution',
      openingMessage: 'Hello',
      windowStart: '09:00',
      windowEnd: '17:00',
      timeZone: 'America/Sao_Paulo',
      dailyMessageLimit: 50,
      minimumDelaySeconds: 10,
      createdByUserId: ownerAId,
    });
    const conversationId = randomUUID();
    await database.insert(conversations).values({
      id: conversationId,
      organizationId: organizationAId,
      provider: 'evolution',
      externalConversationId: `campaign-${conversationId}`,
      channelId: channel.id,
      accountId: opportunity.accountId,
      personId: opportunity.primaryPersonId,
      opportunityId,
    });
    await database.insert(messages).values({
      organizationId: organizationAId,
      conversationId,
      direction: 'outbound',
      actorType: 'assistant',
      bodyText: 'Hello',
      deliveryState: CAMPAIGN_DELIVERED_STATES[0],
      idempotencyKey: `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${campaignId}:${opportunity.leadId}`,
      occurredAt: sentAt,
    });
    await database.insert(outboxEvents).values({
      organizationId: organizationAId,
      eventType: CAMPAIGN_OUTREACH_EVENT,
      aggregateType: CAMPAIGN_AUDIT.entity,
      aggregateId: campaignId,
      idempotencyKey: `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${campaignId}:${opportunity.leadId}`,
      payload: { organizationId: organizationAId, actorUserId: ownerAId, campaignDraftId: campaignId, channelId: channel.id, leadId: opportunity.leadId },
      status: CAMPAIGN_OUTBOX_STATUS.published,
    });
    await database.insert(activities).values({
      organizationId: organizationAId,
      opportunityId,
      type: CAMPAIGN_MEETING_ACTIVITY_TYPE,
      subject: 'Meeting booked after the campaign message',
      occurredAt: new Date('2025-01-03T12:00:00.000Z'),
      createdByUserId: ownerAId,
    });

    const performance = await campaignsRepository.performance(new CampaignPerformanceRepositoryDto(
      organizationAId,
      campaignId,
      new LeadRepositoryAccessDto(organizationAId, ownerAId, true, true),
    ));

    expect(performance?.channels[0]).toMatchObject({ sent: 1, delivered: 1, meetings: 0, opportunitiesCreated: 0, won: 0 });
  });

  it('limits channel access to the member business lines and active organization', async () => {
    const channelForLine = async (tenantId: string, businessLineId: string) => {
      const [channel] = await database.select({ id: messagingChannels.id }).from(messagingChannels)
        .where(and(eq(messagingChannels.organizationId, tenantId), eq(messagingChannels.businessLineId, businessLineId)));
      if (!channel) throw new Error(`No channel fixture for line ${businessLineId}`);
      return channel;
    };
    const channelA1 = await channelForLine(organizationAId, lineA1Id);
    const channelA2 = await channelForLine(organizationAId, lineA2Id);
    const channelB = await channelForLine(organizationBId, lineBId);

    await expect(channelsRepository.canAccessChannel(organizationAId, channelA1.id, memberAId, false)).resolves.toBe(true);
    await expect(channelsRepository.canAccessChannel(organizationAId, channelA2.id, memberAId, false)).resolves.toBe(false);
    await expect(channelsRepository.canAccessChannel(organizationAId, channelA2.id, ownerAId, true)).resolves.toBe(true);
    await expect(channelsRepository.canAccessChannel(organizationAId, channelB.id, ownerAId, true)).resolves.toBe(false);
  });

  it('limits opportunity access to the member business lines and active organization', async () => {
    const opportunityA1Id = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Alpha opportunity');
    const opportunityA2Id = await createOpportunity(organizationAId, lineA2Id, ownerAId, 'Beta opportunity');
    const opportunityBId = await createOpportunity(organizationBId, lineBId, ownerBId, 'Gamma opportunity');

    await expect(opportunitiesRepository.canAccessOpportunity(organizationAId, opportunityA1Id, memberAId, false)).resolves.toBe(true);
    await expect(opportunitiesRepository.canAccessOpportunity(organizationAId, opportunityA2Id, memberAId, false)).resolves.toBe(false);
    await expect(opportunitiesRepository.canAccessOpportunity(organizationAId, opportunityA2Id, ownerAId, true)).resolves.toBe(true);
    await expect(opportunitiesRepository.canAccessOpportunity(organizationAId, opportunityBId, ownerAId, true)).resolves.toBe(false);
  });

  it('returns each assignable closer with only their active business line memberships', async () => {
    const assignees = await opportunitiesRepository.listAssignees(organizationAId, ownerAId, true);

    expect(assignees.find(({ id }) => id === closerA2Id)).toEqual({ id: closerA2Id, name: 'Closer A2', businessLineIds: [lineA2Id] });
    expect(assignees.some(({ id }) => id === memberAId || id === ownerAId)).toBe(false);
  });

  it('only assigns opportunities to closers assigned to the same active business line', async () => {
    const opportunityA1Id = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Alpha assignment opportunity');
    const opportunityA2Id = await createOpportunity(organizationAId, lineA2Id, ownerAId, 'Beta assignment opportunity');

    await expect(opportunitiesRepository.assignOwner(new OpportunityRepositoryAssignOwnerDto(organizationAId, opportunityA1Id, closerA2Id, ownerAId))).resolves.toBe('invalid_assignee');
    await expect(opportunitiesRepository.assignOwner(new OpportunityRepositoryAssignOwnerDto(organizationAId, opportunityA2Id, closerA2Id, ownerAId))).resolves.toMatchObject({ id: opportunityA2Id, ownerUserId: closerA2Id });
  });

  it('blocks cross-line pipeline moves and member mutations outside their assigned line', async () => {
    const opportunityA1Id = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Alpha isolation opportunity');
    const opportunityA2Id = await createOpportunity(organizationAId, lineA2Id, ownerAId, 'Beta isolation opportunity');
    const [opportunityA1] = await database.select({ pipelineId: opportunities.pipelineId }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityA1Id)));
    const [opportunityA2] = await database.select({ pipelineId: opportunities.pipelineId }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityA2Id)));
    if (!opportunityA1?.pipelineId || !opportunityA2?.pipelineId) throw new Error('Pipeline fixture was not created.');
    const transitionTime = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const unauthorizedTransition = transitionOpportunitySchema.parse({
      expectedPipelineId: opportunityA2.pipelineId,
      pipelineId: opportunityA2.pipelineId,
      expectedStage: 'qualification',
      stage: 'closer_contact_pending',
      nextAction: 'Follow up with the prospect',
      nextActionAt: transitionTime,
    });
    await expect(opportunitiesRepository.transition(new OpportunityRepositoryTransitionDto(
      organizationAId, opportunityA2Id, memberAId, false, unauthorizedTransition, null,
    ))).resolves.toBeNull();

    const crossLineMove = transitionOpportunitySchema.parse({
      expectedPipelineId: opportunityA1.pipelineId,
      pipelineId: opportunityA2.pipelineId,
      expectedStage: 'qualification',
      stage: 'qualification',
      reason: 'Move to another business line',
      nextAction: 'Review the opportunity with the team',
      nextActionAt: transitionTime,
    });
    await expect(opportunitiesRepository.transition(new OpportunityRepositoryTransitionDto(
      organizationAId, opportunityA1Id, ownerAId, true, crossLineMove, null,
    ))).resolves.toBe('different_business_line');

    const [unchangedOpportunity] = await database.select({ pipelineId: opportunities.pipelineId, stage: opportunities.stage }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityA1Id)));
    expect(unchangedOpportunity).toEqual({ pipelineId: opportunityA1.pipelineId, stage: 'qualification' });
  });

  it('serializes concurrent stale transitions so only one stage change is recorded', async () => {
    const opportunityId = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Concurrent transition opportunity');
    const [opportunity] = await database.select({ pipelineId: opportunities.pipelineId }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityId)));
    if (!opportunity?.pipelineId) throw new Error('Pipeline fixture was not created.');
    const input = transitionOpportunitySchema.parse({
      expectedPipelineId: opportunity.pipelineId,
      pipelineId: opportunity.pipelineId,
      expectedStage: 'qualification',
      stage: 'closer_contact_pending',
      nextAction: 'Contact the prospect',
      nextActionAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
    const command = () => opportunitiesRepository.transition(new OpportunityRepositoryTransitionDto(
      organizationAId, opportunityId, ownerAId, true, input, null,
    ));

    const results = await Promise.all([command(), command()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((result) => result === null)).toHaveLength(1);
    const [current] = await database.select({ stage: opportunities.stage }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityId)));
    const [history] = await database.select({ total: count() }).from(opportunityStageHistory)
      .where(and(eq(opportunityStageHistory.organizationId, organizationAId), eq(opportunityStageHistory.opportunityId, opportunityId)));
    expect(current?.stage).toBe('closer_contact_pending');
    expect(history?.total).toBe(1);
  });

  it('rolls back the opportunity update when recording its transition history fails', async () => {
    const opportunityId = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Rollback transition opportunity');
    const [opportunity] = await database.select({ pipelineId: opportunities.pipelineId }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityId)));
    if (!opportunity?.pipelineId) throw new Error('Pipeline fixture was not created.');
    const input = transitionOpportunitySchema.parse({
      expectedPipelineId: opportunity.pipelineId,
      pipelineId: opportunity.pipelineId,
      expectedStage: 'qualification',
      stage: 'closer_contact_pending',
      nextAction: 'Contact the prospect',
      nextActionAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });

    await expect(opportunitiesRepository.transition(new OpportunityRepositoryTransitionDto(
      organizationAId, opportunityId, randomUUID(), true, input, null,
    ))).rejects.toThrow();

    const [current] = await database.select({ stage: opportunities.stage }).from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityId)));
    const [history] = await database.select({ total: count() }).from(opportunityStageHistory)
      .where(and(eq(opportunityStageHistory.organizationId, organizationAId), eq(opportunityStageHistory.opportunityId, opportunityId)));
    expect(current?.stage).toBe('qualification');
    expect(history?.total).toBe(0);
  });

  it('reconciles funnel totals by line and organization without mixing tenants or currencies', async () => {
    const opportunityA1OpenId = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Alpha open value');
    const opportunityA1WonId = await createOpportunity(organizationAId, lineA1Id, ownerAId, 'Alpha won USD');
    const opportunityA2WonId = await createOpportunity(organizationAId, lineA2Id, ownerAId, 'Beta won EUR');
    const opportunityBWonId = await createOpportunity(organizationBId, lineBId, ownerBId, 'Gamma tenant exclusion');
    const leadIds = new Map<string, string>();
    for (const opportunityId of [opportunityA1OpenId, opportunityA1WonId, opportunityA2WonId, opportunityBWonId]) {
      const [row] = await database.select({ leadId: opportunities.leadId }).from(opportunities)
        .where(eq(opportunities.id, opportunityId));
      if (row) leadIds.set(opportunityId, row.leadId);
    }
    const leadA1OpenId = leadIds.get(opportunityA1OpenId);
    const leadA1WonId = leadIds.get(opportunityA1WonId);
    if (!leadA1OpenId || !leadA1WonId || leadIds.size !== 4) throw new Error('Lead fixtures were not created.');
    const now = new Date();
    const reportDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
    const dateText = reportDate.toISOString().slice(0, 10);
    const historyAt = (minute: number) => new Date(reportDate.getTime() + minute * 60_000);

    await database.update(opportunities).set({ createdAt: reportDate, updatedAt: reportDate, amount: '100.00', currency: 'USD' })
      .where(and(eq(opportunities.organizationId, organizationAId), eq(opportunities.id, opportunityA1OpenId)));
    for (const [opportunityId, amount, currency] of [
      [opportunityA1WonId, '150.00', 'USD'],
      [opportunityA2WonId, '200.00', 'EUR'],
      [opportunityBWonId, '999.00', 'GBP'],
    ] as const) {
      await database.update(opportunities).set({ stage: 'won', amount, currency, closedAt: reportDate, createdAt: reportDate, updatedAt: reportDate })
        .where(eq(opportunities.id, opportunityId));
    }
    await database.update(leads).set({ createdAt: reportDate, updatedAt: reportDate, status: 'responded' })
      .where(and(eq(leads.organizationId, organizationAId), eq(leads.id, leadA1OpenId)));
    await database.update(leads).set({ createdAt: reportDate, updatedAt: reportDate, status: 'converted_to_sdr' })
      .where(and(eq(leads.organizationId, organizationAId), eq(leads.id, leadA1WonId)));
    await database.insert(leadStatusHistory).values([
      { organizationId: organizationAId, leadId: leadA1OpenId, fromStatus: 'new', toStatus: 'responded', changedByUserId: ownerAId, changedAt: historyAt(1) },
      { organizationId: organizationAId, leadId: leadA1WonId, fromStatus: 'new', toStatus: 'responded', changedByUserId: ownerAId, changedAt: historyAt(2) },
      { organizationId: organizationAId, leadId: leadA1WonId, fromStatus: 'responded', toStatus: 'converted_to_sdr', changedByUserId: ownerAId, changedAt: historyAt(3) },
    ]);

    const query = funnelReportQuerySchema.parse({ from: dateText, to: dateText });
    const lineReport = await reportsRepository.funnel(new FunnelReportRepositoryQueryDto(organizationAId, query, [lineA1Id]));
    const portfolioReport = await reportsRepository.funnel(new FunnelReportRepositoryQueryDto(organizationAId, query, null));

    expect(lineReport).toMatchObject({
      currentOpenCount: 1,
      openWithoutValueCount: 0,
      createdInPeriodCount: 2,
      wonInPeriodCount: 1,
      lostInPeriodCount: 0,
      wonAmountByCurrency: [{ currency: 'USD', amount: '150.00' }],
      leadsCreatedInPeriodCount: 2,
      leadCohorts: [{ leadCount: 2, respondedCount: 2, convertedToSdrCount: 1, opportunityCount: 2, respondedRate: 100, convertedToSdrRate: 50, opportunityRate: 100 }],
    });
    expect(lineReport.pipelineValues).toEqual([{ stage: 'qualification', pipelineStageKey: null, pipelineStageName: null, currency: 'USD', amount: '100.00', opportunityCount: 1 }]);
    expect(lineReport.salesTrend).toEqual([{ date: dateText, leadsCreated: 2, opportunitiesCreated: 2, won: 1, lost: 0 }]);
    expect(portfolioReport).toMatchObject({
      currentOpenCount: 1,
      createdInPeriodCount: 3,
      wonInPeriodCount: 2,
      lostInPeriodCount: 0,
      leadsCreatedInPeriodCount: 3,
      leadCohorts: [{ leadCount: 3, respondedCount: 2, convertedToSdrCount: 1, opportunityCount: 3, respondedRate: 66.7, convertedToSdrRate: 33.3, opportunityRate: 100 }],
    });
    expect(portfolioReport.wonAmountByCurrency).toEqual(expect.arrayContaining([
      { currency: 'USD', amount: '150.00' },
      { currency: 'EUR', amount: '200.00' },
    ]));
    expect(portfolioReport.wonAmountByCurrency).toHaveLength(2);
    expect(portfolioReport.salesTrend).toEqual([{ date: dateText, leadsCreated: 3, opportunitiesCreated: 3, won: 2, lost: 0 }]);
  });

  it('aggregates AI token costs by tenant and tolerates unpriced audit usage', async () => {
    await database.insert(auditEvents).values([
      { organizationId: organizationAId, actorUserId: ownerAId, actorType: 'user', action: ASSISTANT_MANUAL_ACTION.replyDrafted, entityType: 'conversation', afterState: { model: 'claude-sonnet-5-5', usageInputTokens: 800, usageOutputTokens: 120, estimatedCostUsd: '0.0028000000' }, occurredAt: new Date('2026-11-22T12:00:00.000Z') },
      { organizationId: organizationBId, actorUserId: ownerBId, actorType: 'user', action: ASSISTANT_MANUAL_ACTION.replyDrafted, entityType: 'conversation', afterState: { model: 'claude-sonnet-5-5', usageInputTokens: 'unknown', usageOutputTokens: 40, estimatedCostUsd: 'unknown' }, occurredAt: new Date('2026-11-22T13:00:00.000Z') },
    ]);

    const query = platformAiUsageQuerySchema.parse({ from: '2026-11-22', to: '2026-11-23' });
    const points = await platformRepository.aiUsage(query);

    expect(points).toEqual(expect.arrayContaining([
      expect.objectContaining({ organizationId: organizationAId, operation: 'manual_reply_draft', model: 'claude-sonnet-5-5', requestCount: 1, inputTokens: 800, outputTokens: 120, estimatedCostUsd: '0.0028000000', unpricedRequestCount: 0 }),
      expect.objectContaining({ organizationId: organizationBId, operation: 'manual_reply_draft', model: 'claude-sonnet-5-5', requestCount: 1, inputTokens: 0, outputTokens: 40, estimatedCostUsd: null, unpricedRequestCount: 1 }),
    ]));
  });

  it('backfills legacy pipeline data to one default line and remains idempotent', async () => {
    const legacyOrganizationId = randomUUID();
    const legacyUserId = randomUUID();
    const legacyMemberId = randomUUID();
    const legacyPipelineId = randomUUID();
    const createdAt = new Date();
    try {
      await database.insert(organization).values({ id: legacyOrganizationId, name: 'Legacy Test Company', slug: `legacy-test-${legacyOrganizationId.slice(0, 8)}`, createdAt });
      await database.insert(user).values({ id: legacyUserId, name: 'Legacy Owner', email: `legacy-${legacyUserId}@example.test`, emailVerified: true });
      await database.insert(member).values({ id: legacyMemberId, organizationId: legacyOrganizationId, userId: legacyUserId, role: 'owner', createdAt });
      await database.insert(pipelines).values({ id: legacyPipelineId, organizationId: legacyOrganizationId, name: 'Legacy pipeline', businessLineId: null, createdByUserId: legacyUserId });

      runRuntimeMigrations();
      runRuntimeMigrations();

      const [legacyPipeline] = await database.select({ businessLineId: pipelines.businessLineId }).from(pipelines)
        .where(and(eq(pipelines.id, legacyPipelineId), eq(pipelines.organizationId, legacyOrganizationId)));
      const legacyLines = await database.select().from(businessLines).where(eq(businessLines.organizationId, legacyOrganizationId));
      const legacyMemberships = await database.select().from(businessLineMembers)
        .where(eq(businessLineMembers.organizationId, legacyOrganizationId));

      expect(legacyPipeline?.businessLineId).toBe(legacyLines[0]?.id);
      expect(legacyLines).toHaveLength(1);
      expect(legacyLines[0]?.isDefault).toBe(true);
      expect(legacyMemberships).toHaveLength(1);
      expect(legacyMemberships[0]?.memberId).toBe(legacyMemberId);
    } finally {
      await database.delete(organization).where(eq(organization.id, legacyOrganizationId));
      await database.delete(user).where(eq(user.id, legacyUserId));
    }
  });

  async function createLine(tenantId: string, actorId: string, name: string) {
    const input = createBusinessLineSchema.parse({ name, slug: `${name.toLowerCase().replaceAll(' ', '-')}-${randomUUID().slice(0, 8)}` });
    const result = await repository.create(new BusinessLineCreateCommandDto(tenantId, actorId, input, null, false));
    if (typeof result === 'string') throw new Error(`Could not create fixture line: ${result}`);
    return result;
  }

  async function createOpportunity(tenantId: string, businessLineId: string, actorId: string, name: string): Promise<string> {
    const accountId = randomUUID();
    const personId = randomUUID();
    const leadId = randomUUID();
    const pipelineId = randomUUID();
    const opportunityId = randomUUID();
    await database.insert(accounts).values({ id: accountId, organizationId: tenantId, name: `${name} account` });
    await database.insert(people).values({ id: personId, organizationId: tenantId, name: `${name} contact` });
    await database.insert(leads).values({ id: leadId, organizationId: tenantId, businessLineId, accountId, personId, createdByUserId: actorId });
    await database.insert(pipelines).values({ id: pipelineId, organizationId: tenantId, businessLineId, name: `${name} pipeline`, createdByUserId: actorId });
    await database.insert(pipelineStages).values([
      { organizationId: tenantId, pipelineId, key: `qualification-${pipelineId}`, stage: 'qualification', position: 1, isSystem: true, createdByUserId: actorId },
      { organizationId: tenantId, pipelineId, key: `closer-contact-pending-${pipelineId}`, stage: 'closer_contact_pending', position: 2, isSystem: true, createdByUserId: actorId },
    ]);
    await database.insert(opportunities).values({ id: opportunityId, organizationId: tenantId, leadId, accountId, primaryPersonId: personId, name, pipelineId, createdByUserId: actorId });
    return opportunityId;
  }

  function runRuntimeMigrations(): void {
    if (!integrationDatabaseUrl) throw new Error('A local integration database URL is required.');
    execFileSync(process.execPath, [join(__dirname, '../dist/src/db/migrate.js')], {
      env: {
        ...process.env,
        DATABASE_URL: integrationDatabaseUrl,
        BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
        NODE_ENV: 'test',
      },
      stdio: 'pipe',
    });
  }
});
