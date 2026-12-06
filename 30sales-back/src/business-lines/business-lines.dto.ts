import { z } from 'zod';
import { BUSINESS_LINE_STATUSES } from './business-lines.constants';
import { proposalEditorNodeSchema } from '../opportunities/opportunities.dto';
import { isValidCnpj, isValidCpf } from '../common/brazilian-documents';
export const businessLineStatusValues = BUSINESS_LINE_STATUSES;
export const createBusinessLineSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  description: z.string().trim().max(500).optional().transform((value) => value || null),
}).strict();
export const updateBusinessLineSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80).optional(),
  description: z.string().trim().max(500).optional().transform((value) => value || null),
  status: z.enum(BUSINESS_LINE_STATUSES).optional(),
}).strict().refine((input) => Object.keys(input).length > 0);
export const businessLineIdSchema = z.string().uuid();
export const setBusinessLineMembersSchema = z.object({ memberUserIds: z.array(z.string().uuid()).max(100).refine((ids) => new Set(ids).size === ids.length) }).strict();
const issuerText = (max: number) => z.string().trim().max(max).nullable().optional().transform((value) => value || null);
const issuerTaxId = (length: 11 | 14) => z.union([z.string().trim().regex(new RegExp(`^\\d{${length}}$`)), z.literal(''), z.null()]).optional().transform((value) => value || null).refine((value) => !value || (length === 11 ? isValidCpf(value) : isValidCnpj(value)));
const issuerPhone = z.union([z.string().trim().regex(/^(?:\+[1-9]\d{7,14}|\d{8,15})$/), z.literal(''), z.null()]).optional().transform((value) => value || null);
export const updateBusinessLineProposalProfileSchema = z.object({
  issuerName: z.union([z.string().trim().min(2).max(120), z.literal(''), z.null()]).optional().transform((value) => value || null),
  issuerRepresentative: issuerText(160),
  issuerRepresentativeTaxId: issuerTaxId(11),
  issuerStateRegistration: issuerText(40),
  issuerCityRegistration: issuerText(40),
  issuerWebsite: z.union([z.string().trim().url().max(254), z.literal(''), z.null()]).optional().transform((value) => value || null),
  issuerTaxId: issuerTaxId(14),
  issuerEmail: z.union([z.string().trim().email().max(254), z.literal(''), z.null()]).optional().transform((value) => value || null),
  issuerPhone,
  issuerAddress: issuerText(500),
}).strict();
export type CreateBusinessLineDto = z.infer<typeof createBusinessLineSchema>;
export type UpdateBusinessLineDto = z.infer<typeof updateBusinessLineSchema>;
export type SetBusinessLineMembersDto = z.infer<typeof setBusinessLineMembersSchema>;
export type UpdateBusinessLineProposalProfileDto = z.infer<typeof updateBusinessLineProposalProfileSchema>;
export const updateBusinessLineProposalTemplateSchema = z.object({ document: proposalEditorNodeSchema }).strict().superRefine((value, context) => {
  if (value.document.type !== 'doc') context.addIssue({ code: 'custom', message: 'Proposal template must be a rich text document.', path: ['document'] });
  if (JSON.stringify(value.document).length > 40_000) context.addIssue({ code: 'custom', message: 'Proposal template is too large.', path: ['document'] });
});
export type UpdateBusinessLineProposalTemplateDto = z.infer<typeof updateBusinessLineProposalTemplateSchema>;
export class BusinessLineProposalTemplateDto { constructor(readonly version: number | null, readonly document: import('../opportunities/opportunities.dto').ProposalEditorNode | null, readonly createdAt: string | null) {} }

export class BusinessLineProposalProfileDto {
  constructor(readonly issuerName: string | null, readonly issuerRepresentative: string | null, readonly issuerRepresentativeTaxId: string | null, readonly issuerStateRegistration: string | null, readonly issuerCityRegistration: string | null, readonly issuerWebsite: string | null, readonly issuerTaxId: string | null, readonly issuerEmail: string | null, readonly issuerPhone: string | null, readonly issuerAddress: string | null, readonly hasLogo: boolean, readonly logoMimeType: string | null) {}
}

export class BusinessLineRecordDto {
  constructor(
    readonly id: string,
    readonly name: string,
    readonly slug: string,
    readonly description: string | null,
    readonly status: (typeof businessLineStatusValues)[number],
    readonly isDefault: boolean,
    readonly memberCount: number,
    readonly createdAt: string,
  ) {}
}

export class BusinessLineListDto {
  constructor(readonly data: BusinessLineRecordDto[]) {}
}

export class BusinessLineMemberDto {
  constructor(readonly userId: string, readonly name: string, readonly email: string, readonly organizationRole: string) {}
}

export class BusinessLineMembersDto {
  constructor(readonly data: BusinessLineMemberDto[]) {}
}

export class BusinessLineCreateCommandDto {
  constructor(readonly organizationId: string, readonly actorUserId: string, readonly input: CreateBusinessLineDto, readonly correlationId: string | null, readonly isPlatformOrganizationContext: boolean) {}
}

export class BusinessLineMembersCommandDto {
  constructor(readonly organizationId: string, readonly actorUserId: string, readonly businessLineId: string, readonly memberUserIds: string[], readonly correlationId: string | null) {}
}
export class BusinessLineUpdateCommandDto {
  constructor(readonly organizationId: string, readonly actorUserId: string, readonly businessLineId: string, readonly input: UpdateBusinessLineDto, readonly correlationId: string | null) {}
}
