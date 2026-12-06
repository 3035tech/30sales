import { BUSINESS_LINES_API_PATH } from '../../authorizationConstants';
import { request, requestBlob } from '../request';
import { businessLineListSchema, businessLineMembersSchema, businessLineProposalProfileSchema, businessLineProposalTemplateSchema, businessLineSchema, type ProposalEditorNode } from '../contracts';

export const businessLinesApi = {
  list: () => request(BUSINESS_LINES_API_PATH, businessLineListSchema),
  create: (input: { name: string; slug: string; description?: string }) => request(BUSINESS_LINES_API_PATH, businessLineSchema, { method: 'POST', body: JSON.stringify(input) }),
  update: (businessLineId: string, input: { name?: string; slug?: string; description?: string; status?: 'active' | 'paused' | 'archived' }) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}`, businessLineSchema, { method: 'PATCH', body: JSON.stringify(input) }),
  members: (businessLineId: string) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/members`, businessLineMembersSchema),
  setMembers: (businessLineId: string, memberUserIds: string[]) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/members`, businessLineMembersSchema, { method: 'PUT', body: JSON.stringify({ memberUserIds }) }),
  proposalProfile: (businessLineId: string) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/proposal-profile`, businessLineProposalProfileSchema),
  proposalTemplate: (businessLineId: string) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/proposal-template`, businessLineProposalTemplateSchema),
  publishProposalTemplate: (businessLineId: string, document: ProposalEditorNode) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/proposal-template`, businessLineProposalTemplateSchema, { method: 'PUT', body: JSON.stringify({ document }) }),
  updateProposalProfile: (businessLineId: string, input: { issuerName: string | null; issuerRepresentative: string | null; issuerRepresentativeTaxId: string | null; issuerStateRegistration: string | null; issuerCityRegistration: string | null; issuerWebsite: string | null; issuerTaxId: string | null; issuerEmail: string | null; issuerPhone: string | null; issuerAddress: string | null }) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/proposal-profile`, businessLineProposalProfileSchema, { method: 'PUT', body: JSON.stringify(input) }),
  proposalLogo: (businessLineId: string) => requestBlob(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/proposal-profile/logo`),
  uploadProposalLogo: (businessLineId: string, file: File) => { const form = new FormData(); form.set('file', file); return request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/proposal-profile/logo`, businessLineProposalProfileSchema, { method: 'POST', body: form }); },
  removeProposalLogo: (businessLineId: string) => request(`${BUSINESS_LINES_API_PATH}/${encodeURIComponent(businessLineId)}/proposal-profile/logo`, businessLineProposalProfileSchema, { method: 'DELETE' }),
};
