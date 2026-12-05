import { z } from 'zod';

export const BRAZILIAN_STATE_CODES = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'] as const;
export const brazilianStateCodeSchema = z.enum(BRAZILIAN_STATE_CODES);
export type BrazilianStateCode = z.infer<typeof brazilianStateCodeSchema>;

export class BrazilianStateDto {
  constructor(readonly code: BrazilianStateCode, readonly name: string) {}
}

export class BrazilianCityDto {
  constructor(readonly id: number, readonly name: string) {}
}
