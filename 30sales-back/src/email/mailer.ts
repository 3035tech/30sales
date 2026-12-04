import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { requestContext } from '../common/request-context';

const sesClient = new SESv2Client({ region: 'us-west-2' });
const sender = 'info@3035tech.com';
const emailLogger = new Logger('ProductEmail');

function providerMetadata(error: unknown) {
 if (typeof error !== 'object' || error === null || !('$metadata' in error)) return {};
 const metadata = error.$metadata;
 if (typeof metadata !== 'object' || metadata === null) return {};
 return {
  providerRequestId: 'requestId' in metadata && typeof metadata.requestId === 'string' ? metadata.requestId : null,
  httpStatusCode: 'httpStatusCode' in metadata && typeof metadata.httpStatusCode === 'number' ? metadata.httpStatusCode : null,
  attemptCount: 'attempts' in metadata && typeof metadata.attempts === 'number' ? metadata.attempts : null,
  retryDelayMs: 'totalRetryDelay' in metadata && typeof metadata.totalRetryDelay === 'number' ? metadata.totalRetryDelay : null,
 };
}

export async function sendProductEmail(input: { category: 'invitation' | 'verification' | 'password_reset'; to: string; subject: string; text: string; html: string }): Promise<void> {
 const attemptId = randomUUID();
 const correlationId = requestContext.getStore()?.correlationId ?? null;
 const context = { attemptId, correlationId, category: input.category, provider: 'ses' };
 emailLogger.log(JSON.stringify({ event: 'email.submission.started', ...context }));
 try {
  const response = await sesClient.send(new SendEmailCommand({
   FromEmailAddress: sender,
   Destination: { ToAddresses: [input.to] },
   Content: {
    Simple: {
     Subject: { Data: input.subject, Charset: 'UTF-8' },
     Body: {
      Text: { Data: input.text, Charset: 'UTF-8' },
      Html: { Data: input.html, Charset: 'UTF-8' },
     },
    },
   },
  }));
  emailLogger.log(JSON.stringify({ event: 'email.submission.accepted', ...context, providerMessageId: response.MessageId ?? null, ...providerMetadata(response) }));
 } catch (error) {
  const errorType = error instanceof Error ? error.name : 'UnknownError';
  emailLogger.error(JSON.stringify({ event: 'email.submission.failed', ...context, errorType, ...providerMetadata(error) }));
  throw error;
 }
}
