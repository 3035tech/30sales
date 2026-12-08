import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { accounts, externalRecords, leadContacts, leads, people } from '../db/schema';
import { databaseConnectionString } from '../db/connection-string';

// Read-only reconciliation. Never mutate the local database or print API credentials.
const PAGE_SIZE = 200;
const MAX_RETRIES = 5;
const REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_TWENTY_BASE_URL = 'https://twenty.3035service.com';

const apiRecordSchema = z.record(z.string(), z.unknown());
const pageSchema = z.object({
  data: z.object({
    people: z.array(apiRecordSchema).optional(),
    companies: z.array(apiRecordSchema).optional(),
  }).passthrough(),
  pageInfo: z.object({
    hasNextPage: z.boolean(),
    endCursor: z.string().nullable().optional(),
  }).passthrough(),
}).passthrough();

type ApiRecord = z.infer<typeof apiRecordSchema>;
type ApiKind = 'person' | 'company';
type PhoneValue = { path: string; value: string };
type ComparisonRow = {
  kind: ApiKind;
  externalId: string;
  sourceName: string | null;
  sourcePhones: PhoneValue[];
  localId: string | null;
  localName: string | null;
  localPhone: string | null;
  localCandidates: Array<{ id: string; name: string; email: string | null; phone: string | null }>;
  result: 'only_in_twenty' | 'only_in_local' | 'source_has_no_phone' | 'local_phone_missing' | 'phone_matches' | 'phone_differs' | 'ambiguous_local_contacts' | 'ambiguous_local_records';
  linkedLeadIds?: string[];
};

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function sourceName(record: ApiRecord): string | null {
  const nameValue = record.name;
  if (isRecord(nameValue)) {
    const firstName = nonEmptyString(nameValue.firstName);
    const lastName = nonEmptyString(nameValue.lastName);
    return [firstName, lastName].filter(Boolean).join(' ') || null;
  }
  return nonEmptyString(nameValue);
}

function sourceCompanyId(record: ApiRecord): string | null {
  const directId = nonEmptyString(record.companyId);
  if (directId) return directId;
  return isRecord(record.company) ? nonEmptyString(record.company.id) : null;
}

function collectPhones(value: unknown, path = '', insidePhoneField = false): PhoneValue[] {
  if (typeof value === 'string' && insidePhoneField) {
    const phone = nonEmptyString(value);
    const length = phone ? normalizedPhone(phone).length : 0;
    return phone && length >= 7 && length <= 15 ? [{ path: path || 'phone', value: phone }] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => collectPhones(item, `${path}[${index}]`, insidePhoneField));
  }
  if (!isRecord(value)) return [];

  const phones: PhoneValue[] = [];
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    const normalizedKey = key.toLowerCase();
    const phoneContext = insidePhoneField || /phone|telephone/.test(normalizedKey);
    if (typeof child === 'string' && (/phone|telephone/.test(normalizedKey) || (phoneContext && normalizedKey === 'number'))) {
      const phone = nonEmptyString(child);
      if (phone && normalizedPhone(phone).length >= 7 && normalizedPhone(phone).length <= 15) phones.push({ path: childPath, value: phone });
      continue;
    }
    phones.push(...collectPhones(child, childPath, phoneContext));
  }
  return phones;
}

function extractPhones(record: ApiRecord): PhoneValue[] {
  return uniquePhones([
    ...collectPhones(record.phones),
    ...collectPhones(record.phone, 'phone', true),
  ]);
}

function normalizedPhone(value: string): string {
  return value.replace(/\D/g, '');
}

function uniquePhones(values: PhoneValue[]): PhoneValue[] {
  const seen = new Set<string>();
  return values.filter(({ value }) => {
    const normalized = normalizedPhone(value);
    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

async function fetchPage(baseUrl: URL, apiKey: string, kind: ApiKind, cursor?: string): Promise<{ records: ApiRecord[]; nextCursor: string | null }> {
  const collection = kind === 'person' ? 'people' : 'companies';
  const url = new URL(`/rest/${collection}`, baseUrl);
  url.searchParams.set('limit', String(PAGE_SIZE));
  url.searchParams.set('fields', kind === 'person'
    ? 'id,name,emails,phones,company,createdAt,updatedAt'
    : 'id,name,phones,createdAt,updatedAt');
  if (kind === 'person') url.searchParams.set('depth', '1');
  if (cursor) url.searchParams.set('starting_after', cursor);

  let lastError: Error = new Error('Twenty request failed');
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get('retry-after'));
        if (attempt < MAX_RETRIES) {
          await response.body?.cancel();
          await new Promise((resolve) => setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 30_000)
            : Math.min(1000 * 2 ** attempt, 30_000)));
          continue;
        }
      }
      if (!response.ok) throw new Error(`Twenty ${kind} request failed with HTTP ${response.status}`);
      const payload: unknown = await response.json();
      const parsed = pageSchema.parse(payload);
      const records = parsed.data[collection];
      if (!records) throw new Error(`Twenty ${kind} response is missing data.${collection}`);
      const nextCursor = parsed.pageInfo.hasNextPage ? parsed.pageInfo.endCursor ?? null : null;
      if (parsed.pageInfo.hasNextPage && !nextCursor) throw new Error(`Twenty ${kind} response indicates another page without a cursor`);
      return { records, nextCursor };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Unknown Twenty request failure');
      if (attempt < MAX_RETRIES && (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError'))) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 30_000)));
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

async function fetchAll(baseUrl: URL, apiKey: string, kind: ApiKind): Promise<ApiRecord[]> {
  const records: ApiRecord[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await fetchPage(baseUrl, apiKey, kind, cursor);
    records.push(...page.records);
    cursor = page.nextCursor ?? undefined;
    if (cursor && seenCursors.has(cursor)) throw new Error(`Twenty ${kind} pagination cursor repeated`);
    if (cursor) seenCursors.add(cursor);
    process.stdout.write(`Downloaded ${kind}: ${records.length} records\n`);
  } while (cursor);
  return records;
}

function phoneComparison(source: PhoneValue[], local: string | null): ComparisonRow['result'] {
  if (!source.length) return 'source_has_no_phone';
  if (!local) return 'local_phone_missing';
  const localNormalized = normalizedPhone(local);
  return source.some(({ value }) => normalizedPhone(value) === localNormalized) ? 'phone_matches' : 'phone_differs';
}

async function main(): Promise<void> {
  const apiKey = requiredEnvironment('TWENTY_API_KEY');
  const organizationId = requiredEnvironment('TWENTY_LOCAL_ORGANIZATION_ID');
  const databaseUrl = requiredEnvironment('DATABASE_URL');
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const outputDirectory = process.env.TWENTY_RECONCILIATION_DIR ?? join(tmpdir(), '30sales-twenty-reconciliation', runId);
  const baseUrl = new URL(process.env.TWENTY_BASE_URL ?? DEFAULT_TWENTY_BASE_URL);
  if (baseUrl.protocol !== 'https:' && baseUrl.hostname !== 'localhost') throw new Error('TWENTY_BASE_URL must use HTTPS');

  const [twentyPeople, twentyCompanies] = await Promise.all([
    fetchAll(baseUrl, apiKey, 'person'),
    fetchAll(baseUrl, apiKey, 'company'),
  ]);

  const pool = new Pool({ connectionString: databaseConnectionString(databaseUrl), max: 2, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 10_000 });
  const database = drizzle(pool);
  try {
    const localRows = await database.select({
      externalId: externalRecords.externalId,
      recordType: externalRecords.recordType,
      personId: externalRecords.personId,
      accountId: externalRecords.accountId,
      leadId: externalRecords.leadId,
      directPersonName: people.name,
      directPersonPhone: people.phone,
      directAccountName: accounts.name,
      directAccountPhone: accounts.phone,
    }).from(externalRecords)
      .leftJoin(people, and(eq(people.id, externalRecords.personId), eq(people.organizationId, externalRecords.organizationId)))
      .leftJoin(accounts, and(eq(accounts.id, externalRecords.accountId), eq(accounts.organizationId, externalRecords.organizationId)))
      .where(and(eq(externalRecords.organizationId, organizationId), eq(externalRecords.provider, 'twenty')));

    const externalPeople = new Map<string, typeof localRows[number]>();
    const externalCompanies = new Map<string, typeof localRows[number]>();
    for (const row of localRows) {
      if (row.personId) {
        if (externalPeople.has(row.externalId)) throw new Error('Multiple local person mappings found for one Twenty ID');
        externalPeople.set(row.externalId, row);
      }
      if (row.accountId) {
        if (externalCompanies.has(row.externalId)) throw new Error('Multiple local company mappings found for one Twenty ID');
        externalCompanies.set(row.externalId, row);
      }
    }

    const linkedLeadIds = [...new Set(localRows.map((row) => row.leadId).filter((id): id is string => Boolean(id)))];
    const localLeadRows = linkedLeadIds.length ? await database.select({
      id: leads.id,
      accountId: leads.accountId,
      accountName: accounts.name,
      accountPhone: accounts.phone,
      personId: people.id,
      personName: people.name,
      personEmail: people.email,
      personPhone: people.phone,
    }).from(leads)
      .innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
      .leftJoin(people, and(eq(people.id, leads.personId), eq(people.organizationId, leads.organizationId)))
      .where(and(eq(leads.organizationId, organizationId), inArray(leads.id, linkedLeadIds))) : [];
    const relevantLeadRows = localLeadRows;
    const linkedLeadContacts = linkedLeadIds.length ? await database.select({
      leadId: leadContacts.leadId,
      personId: people.id,
      personName: people.name,
      personEmail: people.email,
      personPhone: people.phone,
    }).from(leadContacts)
      .innerJoin(leads, and(eq(leads.id, leadContacts.leadId), eq(leads.organizationId, leadContacts.organizationId)))
      .innerJoin(people, and(eq(people.id, leadContacts.personId), eq(people.organizationId, leadContacts.organizationId)))
      .where(and(eq(leads.organizationId, organizationId), inArray(leadContacts.leadId, linkedLeadIds))) : [];
    const relevantContactRows = linkedLeadContacts;
    const contactCandidatesByLead = new Map<string, Array<{ id: string; name: string; email: string | null; phone: string | null }>>();
    const companyByLead = new Map<string, { id: string; name: string; phone: string | null }>();
    for (const row of relevantLeadRows) {
      companyByLead.set(row.id, { id: row.accountId, name: row.accountName, phone: row.accountPhone });
      if (row.personId && row.personName) contactCandidatesByLead.set(row.id, [{ id: row.personId, name: row.personName, email: row.personEmail, phone: row.personPhone }]);
    }
    for (const row of relevantContactRows) {
      const candidates = contactCandidatesByLead.get(row.leadId) ?? [];
      if (!candidates.some((candidate) => candidate.id === row.personId)) candidates.push({ id: row.personId, name: row.personName, email: row.personEmail, phone: row.personPhone });
      contactCandidatesByLead.set(row.leadId, candidates);
    }
    const localLeadsByExternalId = new Map<string, string[]>();
    for (const row of localRows) {
      if (!row.leadId) continue;
      const ids = localLeadsByExternalId.get(row.externalId) ?? [];
      ids.push(row.leadId);
      localLeadsByExternalId.set(row.externalId, [...new Set(ids)]);
    }
    const inferredCompanyCandidates = new Map<string, Map<string, { id: string; name: string; phone: string | null }>>();
    for (const sourcePerson of twentyPeople) {
      const companyId = sourceCompanyId(sourcePerson);
      const personExternalId = nonEmptyString(sourcePerson.id);
      if (!companyId || !personExternalId) continue;
      const candidateAccounts = inferredCompanyCandidates.get(companyId) ?? new Map<string, { id: string; name: string; phone: string | null }>();
      for (const leadId of localLeadsByExternalId.get(personExternalId) ?? []) {
        const account = companyByLead.get(leadId);
        if (account) candidateAccounts.set(account.id, account);
      }
      inferredCompanyCandidates.set(companyId, candidateAccounts);
    }

    const comparePeople = (sourceRecords: ApiRecord[]): ComparisonRow[] => {
      const rows: ComparisonRow[] = sourceRecords.map((record) => {
        const externalId = nonEmptyString(record.id);
        if (!externalId) throw new Error('Twenty person record has no id');
        const direct = externalPeople.get(externalId);
        const leadIds = localLeadsByExternalId.get(externalId) ?? [];
        const candidates = direct?.directPersonName
          ? [{ id: direct.personId!, name: direct.directPersonName, email: null, phone: direct.directPersonPhone }]
          : [...new Map(leadIds.flatMap((leadId) => contactCandidatesByLead.get(leadId) ?? []).map((person) => [person.id, person])).values()];
        const sourcePhones = extractPhones(record);
        const matchingCandidates = candidates.filter((candidate) => candidate.phone && sourcePhones.some((source) => normalizedPhone(source.value) === normalizedPhone(candidate.phone!)));
        const localCandidate = matchingCandidates.length === 1 ? matchingCandidates[0] : candidates.length === 1 ? candidates[0] : null;
        const result: ComparisonRow['result'] = !direct && leadIds.length === 0 ? 'only_in_twenty'
          : !sourcePhones.length ? 'source_has_no_phone'
            : matchingCandidates.length > 1 ? 'ambiguous_local_contacts'
              : matchingCandidates.length === 1 ? 'phone_matches'
                : candidates.length > 1 ? 'ambiguous_local_contacts'
                : localCandidate ? phoneComparison(sourcePhones, localCandidate.phone)
                  : 'local_phone_missing';
        return {
          kind: 'person', externalId, sourceName: sourceName(record), sourcePhones,
          localId: localCandidate?.id ?? (direct?.personId ?? null),
          localName: localCandidate?.name ?? direct?.directPersonName ?? null,
          localPhone: localCandidate?.phone ?? direct?.directPersonPhone ?? null,
          localCandidates: candidates,
          result,
          linkedLeadIds: leadIds,
        };
      });
      const sourceIds = new Set(sourceRecords.map((record) => nonEmptyString(record.id)).filter((id): id is string => Boolean(id)));
      for (const row of localRows) {
        if (!row.personId && !row.leadId) continue;
        if (row.recordType !== 'person' || sourceIds.has(row.externalId)) continue;
        rows.push({ kind: 'person', externalId: row.externalId, sourceName: null, sourcePhones: [], localId: row.personId, localName: row.directPersonName, localPhone: row.directPersonPhone, localCandidates: [], result: 'only_in_local', linkedLeadIds: row.leadId ? [row.leadId] : [] });
      }
      return rows;
    };

    const compareCompanies = (sourceRecords: ApiRecord[]): ComparisonRow[] => {
      const rows: ComparisonRow[] = sourceRecords.map((record) => {
        const externalId = nonEmptyString(record.id);
        if (!externalId) throw new Error('Twenty company record has no id');
        const direct = externalCompanies.get(externalId);
        const leadIds = localLeadsByExternalId.get(externalId) ?? [];
        const inferred = inferredCompanyCandidates.get(externalId);
        const companyCandidates = [...new Map([
          ...leadIds.map((leadId) => companyByLead.get(leadId)).filter((value): value is { id: string; name: string; phone: string | null } => Boolean(value)),
          ...(inferred?.values() ?? []),
        ].map((company) => [company.id, company])).values()];
        const local = direct?.directAccountName
          ? { id: direct.accountId!, name: direct.directAccountName, phone: direct.directAccountPhone }
          : companyCandidates.length === 1 ? companyCandidates[0] : null;
        const sourcePhones = extractPhones(record);
        const result: ComparisonRow['result'] = !direct && companyCandidates.length === 0 ? 'only_in_twenty'
          : companyCandidates.length > 1 && !direct ? 'ambiguous_local_records'
            : phoneComparison(sourcePhones, local?.phone ?? null);
        return {
          kind: 'company', externalId, sourceName: sourceName(record), sourcePhones,
          localId: local?.id ?? null, localName: local?.name ?? null, localPhone: local?.phone ?? null,
          localCandidates: companyCandidates.map(({ id, name, phone }) => ({ id, name, email: null, phone })), result,
          linkedLeadIds: leadIds,
        };
      });
      const sourceIds = new Set(sourceRecords.map((record) => nonEmptyString(record.id)).filter((id): id is string => Boolean(id)));
      for (const row of localRows) {
        if (row.recordType !== 'company' || sourceIds.has(row.externalId)) continue;
        rows.push({ kind: 'company', externalId: row.externalId, sourceName: null, sourcePhones: [], localId: row.accountId, localName: row.directAccountName, localPhone: row.directAccountPhone, localCandidates: [], result: 'only_in_local' });
      }
      return rows;
    };

    const comparison = [...comparePeople(twentyPeople), ...compareCompanies(twentyCompanies)];
    const summary = {
      generatedAt: new Date().toISOString(),
      organizationId,
      twenty: {
        people: twentyPeople.length,
        peopleWithPhone: twentyPeople.filter((record) => extractPhones(record).length > 0).length,
        peopleWithMultiplePhones: twentyPeople.filter((record) => extractPhones(record).length > 1).length,
        companies: twentyCompanies.length,
        companiesWithPhone: twentyCompanies.filter((record) => extractPhones(record).length > 0).length,
      },
      localMappings: {
        twentyExternalRecords: localRows.length,
        peopleDirect: externalPeople.size,
        peopleLinkedToLead: localRows.filter((row) => row.recordType === 'person' && row.leadId !== null).length,
        companiesDirect: externalCompanies.size,
        companiesInferredFromMappedPeople: inferredCompanyCandidates.size,
      },
      comparison: Object.fromEntries((['person', 'company'] as const).map((kind) => [kind, Object.fromEntries(
        (['only_in_twenty', 'only_in_local', 'source_has_no_phone', 'local_phone_missing', 'phone_matches', 'phone_differs', 'ambiguous_local_contacts', 'ambiguous_local_records'] as const)
          .map((result) => [result, comparison.filter((row) => row.kind === kind && row.result === result).length]),
      )])),
      updateApplied: false,
    };

    await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
    await chmod(outputDirectory, 0o700);
    const outputFiles = [
      join(outputDirectory, 'twenty-people.json'),
      join(outputDirectory, 'twenty-companies.json'),
      join(outputDirectory, 'local-comparison.json'),
      join(outputDirectory, 'summary.json'),
    ];
    await Promise.all([
      writeFile(outputFiles[0], `${JSON.stringify(twentyPeople, null, 2)}\n`, { mode: 0o600 }),
      writeFile(outputFiles[1], `${JSON.stringify(twentyCompanies, null, 2)}\n`, { mode: 0o600 }),
      writeFile(outputFiles[2], `${JSON.stringify(comparison, null, 2)}\n`, { mode: 0o600 }),
      writeFile(outputFiles[3], `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 }),
    ]);
    await Promise.all(outputFiles.map((filePath) => chmod(filePath, 0o600)));
    process.stdout.write(`Reconciliation completed. Reports saved in ${outputDirectory}\n`);
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown reconciliation failure';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
