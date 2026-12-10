import { z } from 'zod';

export const googleOAuthCallbackSchema = z.object({ state: z.string().min(32).max(256), code: z.string().min(1).max(4096).optional(), error: z.string().max(200).optional() }).strict();
export class GoogleCalendarStatusDto {
  constructor(readonly configured: boolean, readonly connected: boolean, readonly email: string | null, readonly connectedAt: string | null) {}
}
export class GoogleCalendarAuthorizationDto { constructor(readonly authorizationUrl: string) {} }
