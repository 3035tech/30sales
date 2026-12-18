/**
 * Validates that shared enum constants are in sync between backend source
 * and the frontend contracts.ts / notificationConstants.ts files.
 *
 * Run: npx ts-node scripts/validate-contracts.ts
 * On mismatch exits with code 1 — suitable for CI.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const FRONT = join(__dirname, '../../30sales-front/src');
const BACK = join(__dirname, '../src');

function readFile(filePath: string): string {
  return readFileSync(filePath, 'utf-8');
}

/** Extracts string values from `const VAR = ['a','b','c'] as const` */
function extractArray(content: string, varName: string): string[] | null {
  const re = new RegExp(`(?:export )?const ${varName}\\s*=\\s*\\[([^\\]]+)\\]\\s*(?:as\\s+const)?`);
  const m = content.match(re);
  if (!m) return null;
  return m[1].split(',').map((s) => s.trim().replace(/^['"`]|['"`]$/g, '')).filter(Boolean);
}

/** Extracts values from `const VAR = { key: 'value', ... } as const` */
function extractObjectValues(content: string, varName: string): string[] | null {
  const re = new RegExp(`(?:export )?const ${varName}\\s*=\\s*\\{([^}]+)\\}\\s*(?:as\\s+const)?`);
  const m = content.match(re);
  if (!m) return null;
  const valueRe = /:\s*['"`]([^'"`]+)['"`]/g;
  const values: string[] = [];
  let vm;
  while ((vm = valueRe.exec(m[1])) !== null) values.push(vm[1]);
  return values.length ? values : null;
}

/** Extracts values from inline `z.enum(['a','b','c'])` assigned to `const varName = z.enum(...)` */
function extractZodEnum(content: string, varName: string): string[] | null {
  const re = new RegExp(`(?:export )?const ${varName}\\s*=\\s*z\\.enum\\(\\[([^\\]]+)\\]\\)`);
  const m = content.match(re);
  if (!m) return null;
  return m[1].split(',').map((s) => s.trim().replace(/^['"`]|['"`]$/g, '')).filter(Boolean);
}

const contracts = readFile(join(FRONT, 'lib/api/contracts.ts'));
const notificationConst = readFile(join(FRONT, 'lib/api/notificationConstants.ts'));
const oppConst = readFile(join(BACK, 'opportunities/opportunities.constants.ts'));
const leadsConst = readFile(join(BACK, 'leads/constants.ts'));
const campaignsConst = readFile(join(BACK, 'campaigns/campaigns.constants.ts'));
const notificationsConst = readFile(join(BACK, 'notifications/notifications.constants.ts'));

type Pair = {
  label: string;
  frontend: string[] | null;
  backend: string[] | null;
};

const pairs: Pair[] = [
  {
    label: 'OPPORTUNITY_STAGE_VALUES (front contracts.ts) ↔ OPPORTUNITY_STAGES (back)',
    frontend: extractArray(contracts, 'OPPORTUNITY_STAGE_VALUES'),
    backend: extractArray(oppConst, 'OPPORTUNITY_STAGES'),
  },
  {
    label: 'OPPORTUNITY_FORECAST_CATEGORY_VALUES (front) ↔ OPPORTUNITY_FORECAST_CATEGORIES (back)',
    frontend: extractArray(contracts, 'OPPORTUNITY_FORECAST_CATEGORY_VALUES'),
    backend: extractArray(oppConst, 'OPPORTUNITY_FORECAST_CATEGORIES'),
  },
  {
    label: 'OPPORTUNITY_LOSS_REASON_CATEGORY_VALUES (front) ↔ OPPORTUNITY_LOSS_REASON_CATEGORIES (back)',
    frontend: extractArray(contracts, 'OPPORTUNITY_LOSS_REASON_CATEGORY_VALUES'),
    backend: extractArray(oppConst, 'OPPORTUNITY_LOSS_REASON_CATEGORIES'),
  },
  {
    label: 'leadStatus z.enum (front contracts.ts) ↔ LEAD_STATUSES (back)',
    frontend: extractZodEnum(contracts, 'leadStatus'),
    backend: extractArray(leadsConst, 'LEAD_STATUSES'),
  },
  {
    label: 'LEAD_SOURCE_VALUES (front contracts.ts) ↔ LEAD_SOURCES (back)',
    frontend: extractArray(contracts, 'LEAD_SOURCE_VALUES'),
    backend: extractArray(leadsConst, 'LEAD_SOURCES'),
  },
  {
    label: 'SDR_READINESS_BLOCKERS (front contracts.ts) ↔ SDR_READINESS_BLOCKER values (back)',
    frontend: extractArray(contracts, 'SDR_READINESS_BLOCKERS'),
    backend: extractObjectValues(leadsConst, 'SDR_READINESS_BLOCKER'),
  },
  {
    label: 'CAMPAIGN_DRAFT_STATUSES (front contracts.ts) ↔ CAMPAIGN_DRAFT_STATUSES (back)',
    frontend: extractArray(contracts, 'CAMPAIGN_DRAFT_STATUSES'),
    backend: extractArray(campaignsConst, 'CAMPAIGN_DRAFT_STATUSES'),
  },
  {
    label: 'USER_NOTIFICATION_TYPE values (front notificationConstants) ↔ USER_NOTIFICATION_TYPE values (back)',
    frontend: extractObjectValues(notificationConst, 'USER_NOTIFICATION_TYPE'),
    backend: extractObjectValues(notificationsConst, 'USER_NOTIFICATION_TYPE'),
  },
];

let failures = 0;
for (const { label, frontend, backend } of pairs) {
  if (!frontend || !backend) {
    console.error(`PARSE ERROR: could not extract values for "${label}"`);
    console.error(`  frontend: ${frontend === null ? 'null' : JSON.stringify(frontend)}`);
    console.error(`  backend:  ${backend === null ? 'null' : JSON.stringify(backend)}`);
    failures++;
    continue;
  }

  const frontSet = new Set(frontend);
  const backSet = new Set(backend);
  const missingFromFront = backend.filter((v) => !frontSet.has(v));
  const extraInFront = frontend.filter((v) => !backSet.has(v));

  if (missingFromFront.length || extraInFront.length) {
    failures++;
    console.error(`MISMATCH: ${label}`);
    if (missingFromFront.length) console.error(`  missing from frontend: ${missingFromFront.join(', ')}`);
    if (extraInFront.length) console.error(`  extra in frontend:     ${extraInFront.join(', ')}`);
  } else {
    console.log(`✓  ${label} (${backend.length} values)`);
  }
}

if (failures) {
  console.error(`\n${failures} mismatch(es) found — update frontend contracts.ts or backend constants to sync them.`);
  process.exit(1);
} else {
  console.log('\nAll contract enum values are in sync.');
}
