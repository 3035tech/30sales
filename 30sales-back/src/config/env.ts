import { z } from 'zod';
import { isIP } from 'node:net';
const REDIS_URL_SCHEMES = ['redis:', 'rediss:'] as const;
const proxyListSchema = z.string().default('').transform((value) => value.split(',').map((proxy) => proxy.trim()).filter(Boolean));
const evolutionPrivateHostListSchema = z.string().default('').transform((value) => value.split(',').map((host) => host.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean)).refine((hosts) => hosts.every((host) => !isIP(host) && host.length <= 253 && host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))), 'EVOLUTION_ALLOWED_PRIVATE_HOSTS must contain exact DNS hostnames, without schemes, ports, wildcards, or IP addresses');
const envSchema = z.object({
 NODE_ENV: z.enum(['development','test','production']).default('development'), PORT: z.coerce.number().int().positive().default(3000), DATABASE_URL: z.string().min(1), DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(40).default(10), BETTER_AUTH_SECRET: z.string().min(32), BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'), FRONTEND_URL: z.string().url().default('http://localhost:5173'), REDIS_URL: z.string().url().refine(value => REDIS_URL_SCHEMES.some(scheme => scheme === new URL(value).protocol)).optional(), TRUSTED_PROXY_CIDRS: proxyListSchema, EVOLUTION_ALLOWED_PRIVATE_HOSTS: evolutionPrivateHostListSchema, EVOLUTION_WEBHOOK_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(6), AWS_ACCESS_KEY_ID: z.string().optional(), AWS_SECRET_ACCESS_KEY: z.string().optional(), CHANNEL_CREDENTIALS_ENCRYPTION_KEY: z.string().optional(), GOOGLE_OAUTH_CLIENT_ID: z.string().optional(), GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(), GOOGLE_OAUTH_REDIRECT_URI: z.string().url().optional(), ANTHROPIC_API_KEY: z.string().optional(), OPENAI_API_KEY: z.string().optional(), META_GRAPH_API_VERSION: z.string().regex(/^v\d+\.0$/).default('v27.0'), META_APP_SECRET: z.string().optional(), META_WEBHOOK_VERIFY_TOKEN: z.string().optional()
}).superRefine((value, ctx) => {
 for (const proxy of value.TRUSTED_PROXY_CIDRS) {
  const [address, prefix, ...extra] = proxy.split('/');
  const family = isIP(address);
  const maxPrefix = family === 4 ? 32 : family === 6 ? 128 : -1;
  if (extra.length || maxPrefix < 0 || (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > maxPrefix))) ctx.addIssue({ code: 'custom', message: 'TRUSTED_PROXY_CIDRS must contain comma-separated IP addresses or CIDRs', path: ['TRUSTED_PROXY_CIDRS'] });
 }
 if (value.NODE_ENV === 'production') {
  for (const [key, rawUrl] of [['BETTER_AUTH_URL', value.BETTER_AUTH_URL], ['FRONTEND_URL', value.FRONTEND_URL]] as const) {
   const url = new URL(rawUrl);
   if (url.protocol !== 'https:') ctx.addIssue({ code: 'custom', message: `${key} must use HTTPS in production`, path: [key] });
   if (url.username || url.password || url.search || url.hash) ctx.addIssue({ code: 'custom', message: `${key} must be an origin URL without credentials, query, or fragment`, path: [key] });
  }
 }
 if (value.NODE_ENV === 'production' && !value.REDIS_URL) ctx.addIssue({ code: 'custom', message: 'REDIS_URL is required in production', path: ['REDIS_URL'] });
 if (value.NODE_ENV === 'production' && value.TRUSTED_PROXY_CIDRS.length === 0) ctx.addIssue({ code: 'custom', message: 'TRUSTED_PROXY_CIDRS is required in production; configure the actual ingress proxy addresses', path: ['TRUSTED_PROXY_CIDRS'] });
 if (value.NODE_ENV === 'production' && !value.CHANNEL_CREDENTIALS_ENCRYPTION_KEY) ctx.addIssue({ code: 'custom', message: 'CHANNEL_CREDENTIALS_ENCRYPTION_KEY is required in production', path: ['CHANNEL_CREDENTIALS_ENCRYPTION_KEY'] });
 if (Boolean(value.GOOGLE_OAUTH_CLIENT_ID) !== Boolean(value.GOOGLE_OAUTH_CLIENT_SECRET)) ctx.addIssue({ code: 'custom', message: 'GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET must be configured together', path: ['GOOGLE_OAUTH_CLIENT_ID'] });
 if (Boolean(value.AWS_ACCESS_KEY_ID) !== Boolean(value.AWS_SECRET_ACCESS_KEY)) ctx.addIssue({ code: 'custom', message: 'AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be configured together', path: ['AWS_ACCESS_KEY_ID'] });
 if (value.CHANNEL_CREDENTIALS_ENCRYPTION_KEY) {
  const key = Buffer.from(value.CHANNEL_CREDENTIALS_ENCRYPTION_KEY, 'base64');
  if (key.length !== 32 || key.toString('base64').replace(/=+$/, '') !== value.CHANNEL_CREDENTIALS_ENCRYPTION_KEY.replace(/=+$/, '')) ctx.addIssue({ code: 'custom', message: 'CHANNEL_CREDENTIALS_ENCRYPTION_KEY must be base64 for exactly 32 bytes', path: ['CHANNEL_CREDENTIALS_ENCRYPTION_KEY'] });
 }
});
export const env = envSchema.parse(process.env);
