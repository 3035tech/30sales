import { CampaignsWorkspace } from './campaigns/CampaignsWorkspace'
import { Tabs } from '../components/ui/TabList'

import { Button, CheckboxField, IconButton, NumericField, SelectField, TextField, TextareaField } from '../components/ui/FormControls'
import { PhoneField } from '../components/ui/PhoneField'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Bot, Check, ChevronLeft, ChevronRight, Loader2, MessageCirclePlus, MessageSquareText, Plus, RefreshCw, Repeat2, Search, SlidersHorizontal, Sparkles, Star, Trash2, Users, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { DataTable, type DataTableColumn } from '../components/ui/DataTable'
import { PaginationPages } from '../components/ui/PaginationPages'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { Modal } from '../components/ui/Modal'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { handleTabListKeyDown } from '../components/ui/tabs'
import { formatOperationDateTime } from '../lib/dateTime'
import { ACCOUNT_SEGMENT_FILTER, api, ApiError, CONTACT_OUTREACH_BASIS, CONTACT_OUTREACH_BASIS_VALUES, CONTACT_OUTREACH_DECISION, CONTACT_OUTREACH_DECISION_VALUES, LEAD_SOURCE_VALUES, SDR_READINESS_BLOCKER, SDR_PREVIEW_PAGE_SIZE, parseLeadStatus, type AccountSegmentDto, type BrazilianCityDto, type BrazilianStateDto, type BusinessLineDto, type ChannelDto, type CreateLeadContactInput, type CreateLeadInput, type CreateQualificationFactInput, type FollowUpSequenceDto, type LeadAssigneeDto, type LeadContactDto, type LeadDto, type LeadDuplicateCandidateDto, type LeadSortBy, type LeadStatus, type QualificationFactDto, type QualificationFactPageDto, type QualificationSuggestionDto, type SdrPreviewChannelDto, type SdrPreviewDto, type SdrReadinessDto } from '../lib/api'
import { isBrazilianLandline } from '../lib/brazilianDocuments'
import { ACCOUNT_MARKET_FILTER, ACCOUNT_MARKET_SEGMENTS } from '../lib/accountConstants'
import { LEAD_QUALIFICATION_FACT_KEY, LEAD_QUALIFICATION_FACT_KEYS, LEAD_QUALIFICATION_FACT_LIMITS, LEAD_QUALIFICATION_FACT_SOURCE, LEAD_QUALIFICATION_FACT_STATE, LEAD_QUALIFICATION_FACT_STATES, LEAD_QUALIFICATION_SUGGESTION_ERROR_CODE } from '../lib/leadQualificationConstants'
import { PAGINATION_MINIMUM_PAGE_COUNT, PAGINATION_OFFSET_START } from '../lib/paginationConstants'
import { EMPTY_IDENTIFIER } from '../lib/inboxConstants'
import { ASYNC_RESULT_STATUS, LEAD_ACCOUNT_CONTACT_LIMITS, LEAD_CONTACT_ERROR_CODE, LEAD_CONTACT_MODAL_TAB, LEAD_CONTACT_MODAL_TAB_ID, LEAD_CONTACT_PRIMARY_SORT_ORDER } from '../lib/leadContactConstants'

import i18n from '../lib/i18n'
import './LeadsWorkspace.css'
import './LeadDuplicateReview.css'
import './LeadProfile.css'

function WhatsAppMark({ size = 17 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.198-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.372-.025-.521-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.273.297-1.04 1.016-1.04 2.479s1.065 2.876 1.213 3.074c.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.693.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.999-3.648-.235-.374a9.832 9.832 0 0 1-1.51-5.26c.002-5.45 4.436-9.884 9.89-9.884 2.64 0 5.122 1.03 6.985 2.897a9.825 9.825 0 0 1 2.89 6.99c-.003 5.45-4.437 9.889-9.882 9.889m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.893c-.001 2.096.547 4.142 1.588 5.946L.057 24l6.304-1.654a11.882 11.882 0 0 0 5.684 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.82 11.82 0 0 0-3.479-8.413Z" /></svg>
}

const statusOrder: LeadStatus[] = ['new', 'researching', 'ready', 'queued', 'contacting', 'responded', 'converted_to_sdr', 'invalid_contact', 'no_channel', 'out_of_profile', 'duplicate_review', 'no_response', 'paused', 'do_not_contact']
const sourceOrder: NonNullable<CreateLeadInput['source']>[] = [...LEAD_SOURCE_VALUES]
const qualificationSuggestionKey = (suggestion: QualificationSuggestionDto) => `${suggestion.factKey}:${suggestion.sourceMessageId}:${suggestion.evidence}`
const greeting = () => new Date().getHours() < 12 ? 'Bom dia' : 'Boa tarde'
const renderFirstContactMessage = (template: string, lead: LeadDto, businessLine: string, contactName = lead.contactName, senderName = '') => template
  .replace(/\{\{\s*greeting\s*\}\}/g, greeting())
  .replace(/\{\{\s*first_name\s*\}\}/g, contactName?.trim().split(/\s+/)[0] ?? '')
  .replace(/\{\{\s*company_name\s*\}\}/g, lead.accountName.trim())
  .replace(/\{\{\s*business_line\s*\}\}/g, businessLine.trim())
  .replace(/\{\{\s*sender_name\s*\}\}/g, senderName.trim().split(/\s+/)[0] ?? '')
  .replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim()
const MANUAL_FIRST_CONTACT_TEMPLATE = '{{greeting}}, tudo bem? Aqui é {{sender_name}}, do {{business_line}}. Falo com o pessoal da {{company_name}}?'
const isFirstContactTemplateUsable = (template: string) => template.trim().length > 0 && !/\{\{\s*sender_name\s*\}\}/.test(template)
const selectFirstContactTemplate = (templates: readonly string[], leadId: string) => {
  if (!templates.length) return undefined
  let hash = 0
  for (const character of leadId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return templates[hash % templates.length]
}
const isManualOutreachChannel = (channel: ChannelDto, businessLineId: string | null) => Boolean(businessLineId) && channel.businessLineId === businessLineId && channel.provider === 'evolution' && channel.isActive && channel.isConfigured && ['outbound', 'hybrid'].includes(channel.operationMode) && channel.connectionStatus !== 'connecting' && channel.connectionStatus !== 'disconnected'
type SortDirection = 'asc' | 'desc'
type OutreachDecision = (typeof CONTACT_OUTREACH_DECISION)[keyof typeof CONTACT_OUTREACH_DECISION]
type OutreachBasis = (typeof CONTACT_OUTREACH_BASIS)[keyof typeof CONTACT_OUTREACH_BASIS]
type OutreachDraft = { decision: OutreachDecision; basis: OutreachBasis | ''; evidence: string }
type AccountContactPage = Awaited<ReturnType<typeof api.leads.accountContacts>>
const defaultQualificationFactForm: CreateQualificationFactInput = { factKey: LEAD_QUALIFICATION_FACT_KEY.need, value: '', state: LEAD_QUALIFICATION_FACT_STATE.confirmed, source: LEAD_QUALIFICATION_FACT_SOURCE.manual, evidence: '' }
const readinessActionForBlocker = (blocker: SdrReadinessDto['blockers'][number]): 'contacts' | 'channels' | 'assistant' | null => {
  if (blocker === SDR_READINESS_BLOCKER.primaryContactMissing || blocker === SDR_READINESS_BLOCKER.phoneMissing) return 'contacts'
  if (blocker === SDR_READINESS_BLOCKER.activeChannelMissing) return 'channels'
  if (blocker === SDR_READINESS_BLOCKER.assistantDisabled) return 'assistant'
  return null
}

export function LeadsWorkspace({ initialSearch = '', currentUserId, currentUserName = '', onSearchInbox, onOpenInbox, isPlatformAdmin = false, businessLines: businessLinesProp }: { initialSearch?: string; currentUserId?: string; currentUserName?: string; onSearchInbox: (search: string) => void; onOpenInbox: (conversationId: string) => void; isPlatformAdmin?: boolean; businessLines?: BusinessLineDto[] }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const contactsRequestId = useRef(0)
  const [searchParams, setSearchParams] = useSearchParams()
  const globalBusinessLineId = searchParams.get('businessLineId') ?? ''
  const [leads, setLeads] = useState<LeadDto[]>([])
  const [total, setTotal] = useState(0)
  const [hasNextPage, setHasNextPage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<LeadStatus | ''>('')
  const [sourceFilter, setSourceFilter] = useState<NonNullable<CreateLeadInput['source']> | ''>('')
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [segmentFilter, setSegmentFilter] = useState('')
  const [marketFilter, setMarketFilter] = useState<string>(ACCOUNT_MARKET_FILTER.all)
  const [studentCountMin, setStudentCountMin] = useState<number | null>(null)
  const [studentCountMax, setStudentCountMax] = useState<number | null>(null)
  const [cityFilter, setCityFilter] = useState('')
  const [stateFilter, setStateFilter] = useState('')
  const [states, setStates] = useState<BrazilianStateDto[]>([])
  const [statesLoading, setStatesLoading] = useState(true)
  const [statesFailed, setStatesFailed] = useState(false)
  const [cities, setCities] = useState<BrazilianCityDto[]>([])
  const [citiesLoading, setCitiesLoading] = useState(false)
  const [citiesFailed, setCitiesFailed] = useState(false)
  const [assignees, setAssignees] = useState<LeadAssigneeDto[] | null>(null)
  const [segments, setSegments] = useState<AccountSegmentDto[]>([])
  const [businessLinesFetched, setBusinessLinesFetched] = useState<BusinessLineDto[]>([])
  const businessLines = businessLinesProp ?? businessLinesFetched
  const [businessLineFilter, setBusinessLineFilter] = useState('')
  const [sortBy, setSortBy] = useState<LeadSortBy>('nextActionAt')
  const hasActiveFilters = Boolean(search || businessLineFilter || statusFilter || sourceFilter || assigneeFilter || segmentFilter || marketFilter !== ACCOUNT_MARKET_FILTER.all || studentCountMin !== null || studentCountMax !== null || cityFilter.trim() || stateFilter.trim())
  const clearFilters = () => { setQuery(''); setSearch(''); setBusinessLineFilter(''); setStatusFilter(''); setSourceFilter(''); setAssigneeFilter(''); setSegmentFilter(''); setMarketFilter(ACCOUNT_MARKET_FILTER.all); setStudentCountMin(null); setStudentCountMax(null); setCityFilter(''); setStateFilter(''); setOffset(0); setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('businessLineId'); return next }) }
  const [showMoreFilters, setShowMoreFilters] = useState(() => localStorage.getItem('leads_more_filters') === '1')
  const hasSecondaryFilters = Boolean(segmentFilter || marketFilter !== ACCOUNT_MARKET_FILTER.all || studentCountMin !== null || studentCountMax !== null || cityFilter.trim() || stateFilter.trim() || assigneeFilter)
  const secondaryFilterCount = Number(Boolean(segmentFilter)) + Number(marketFilter !== ACCOUNT_MARKET_FILTER.all) + Number(studentCountMin !== null) + Number(studentCountMax !== null) + Number(Boolean(cityFilter.trim())) + Number(Boolean(stateFilter.trim())) + Number(Boolean(assigneeFilter))
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  const [pageSize, setPageSize] = useState(25)
  const [offset, setOffset] = useState(0)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const [leadToDelete, setLeadToDelete] = useState<LeadDto | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [startConversationLead, setStartConversationLead] = useState<LeadDto | null>(null)
  const [startConversationContacts, setStartConversationContacts] = useState<LeadContactDto[]>([])
  const [startConversationContactId, setStartConversationContactId] = useState('')
  const [startConversationChannels, setStartConversationChannels] = useState<ChannelDto[]>([])
  const [manualOutreachChannels, setManualOutreachChannels] = useState<ChannelDto[]>([])
  const [startConversationChannelId, setStartConversationChannelId] = useState('')
  const [startConversationMessage, setStartConversationMessage] = useState('')
  const [startConversationMessageEdited, setStartConversationMessageEdited] = useState(false)
  const [startConversationHasTemplate, setStartConversationHasTemplate] = useState(false)
  const [startConversationCompanyPhone, setStartConversationCompanyPhone] = useState('')
  const [startConversationCompanyContact, setStartConversationCompanyContact] = useState<LeadContactDto | null>(null)
  const [startConversationCompanyContactName, setStartConversationCompanyContactName] = useState('')
  const [startConversationCompanyName, setStartConversationCompanyName] = useState('')
  const [startConversationIdempotencyKey, setStartConversationIdempotencyKey] = useState('')
  const [confirmAssignedLeadSend, setConfirmAssignedLeadSend] = useState(false)
  const [startConversationLoading, setStartConversationLoading] = useState(false)
  const [startConversationError, setStartConversationError] = useState('')
  const [startConversationPhoneCheck, setStartConversationPhoneCheck] = useState<{ key: string; status: 'checking' | 'available' | 'not-whatsapp' | 'failed' } | null>(null)
  const [startConversationPhoneCheckAttempt, setStartConversationPhoneCheckAttempt] = useState(0)
  const [sendingFirstMessageLeadId, setSendingFirstMessageLeadId] = useState<string | null>(null)
  const [form, setForm] = useState<CreateLeadInput>({ businessLineId: '', accountName: '', contactName: '', email: '', phone: '', source: 'manual' })
  const [duplicateCandidates, setDuplicateCandidates] = useState<LeadDuplicateCandidateDto[] | null>(null)
  const [duplicateOverrideReason, setDuplicateOverrideReason] = useState('')
  const [checkingDuplicates, setCheckingDuplicates] = useState(false)
  const [contactsLead, setContactsLead] = useState<LeadDto | null>(null)
  const [activeContactsTab, setActiveContactsTab] = useState<(typeof LEAD_CONTACT_MODAL_TAB)[keyof typeof LEAD_CONTACT_MODAL_TAB]>(LEAD_CONTACT_MODAL_TAB.contacts)
  const [leadContacts, setLeadContacts] = useState<LeadContactDto[]>([])
  const [qualificationFacts, setQualificationFacts] = useState<QualificationFactPageDto | null>(null)
  const [qualificationFactsLoading, setQualificationFactsLoading] = useState(false)
  const [qualificationFactsSaving, setQualificationFactsSaving] = useState(false)
  const [qualificationFactsError, setQualificationFactsError] = useState('')
  const [qualificationSuggestions, setQualificationSuggestions] = useState<QualificationSuggestionDto[]>([])
  const [qualificationSuggestionsGenerated, setQualificationSuggestionsGenerated] = useState(false)
  const [qualificationSuggestionsLoading, setQualificationSuggestionsLoading] = useState(false)
  const [qualificationSuggestionsError, setQualificationSuggestionsError] = useState('')
  const [qualificationConversationMissing, setQualificationConversationMissing] = useState(false)
  const [savingQualificationSuggestionKey, setSavingQualificationSuggestionKey] = useState('')
  const [qualificationFactsOffset, setQualificationFactsOffset] = useState<number>(LEAD_QUALIFICATION_FACT_LIMITS.offsetStart)
  const [qualificationFactForm, setQualificationFactForm] = useState<CreateQualificationFactInput>(defaultQualificationFactForm)
  const [accountContacts, setAccountContacts] = useState<AccountContactPage | null>(null)
  const [accountContactsLoading, setAccountContactsLoading] = useState(false)
  const [accountContactsError, setAccountContactsError] = useState('')
  const [accountContactsOffset, setAccountContactsOffset] = useState<number>(LEAD_ACCOUNT_CONTACT_LIMITS.offsetStart)
  const [linkingAccountContactId, setLinkingAccountContactId] = useState('')

  useEffect(() => { setBusinessLineFilter(globalBusinessLineId); setOffset(0) }, [globalBusinessLineId])
  const [contactsLoading, setContactsLoading] = useState(false)
  const [contactsSaving, setContactsSaving] = useState(false)
  const [contactsError, setContactsError] = useState('')
  const [contactsGuidance, setContactsGuidance] = useState('')
  const [readinessLead, setReadinessLead] = useState<LeadDto | null>(null)
  const [readiness, setReadiness] = useState<SdrReadinessDto | null>(null)
  const [readinessLoading, setReadinessLoading] = useState(false)
  const [readinessError, setReadinessError] = useState(false)
  const [outreachDrafts, setOutreachDrafts] = useState<Record<string, OutreachDraft>>({})
  const [outreachSavingContactId, setOutreachSavingContactId] = useState<string | null>(null)
  const [sdrPreviewOpen, setSdrPreviewOpen] = useState(false)
  const [sdrPreview, setSdrPreview] = useState<SdrPreviewDto | null>(null)
  const [sdrPreviewChannels, setSdrPreviewChannels] = useState<SdrPreviewChannelDto[]>([])
  const [sdrPreviewChannelId, setSdrPreviewChannelId] = useState('')
  const [sdrPreviewLoading, setSdrPreviewLoading] = useState(false)
  const [sdrPreviewError, setSdrPreviewError] = useState(false)
  const [bulkApproveBasis, setBulkApproveBasis] = useState('')
  const [bulkApproveEvidence, setBulkApproveEvidence] = useState('')
  const [bulkApproveLoading, setBulkApproveLoading] = useState(false)
  const [bulkApproveMessage, setBulkApproveMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [contactForm, setContactForm] = useState<CreateLeadContactInput>({ name: '', email: '', phone: '', jobTitle: '', isInterested: false, referralNote: '', notes: '' })
  const [enrollLead, setEnrollLead] = useState<LeadDto | null>(null)
  const [enrollSequences, setEnrollSequences] = useState<FollowUpSequenceDto[]>([])
  const [enrollSequenceId, setEnrollSequenceId] = useState('')
  const [enrollLoading, setEnrollLoading] = useState(false)
  const [enrollSaving, setEnrollSaving] = useState(false)
  const [enrollError, setEnrollError] = useState('')
  const studentRangeInvalid = studentCountMin !== null && studentCountMax !== null && studentCountMin > studentCountMax
  const isMySdrQueue = Boolean(currentUserId && assigneeFilter === currentUserId && statusFilter === 'queued' && sortBy === 'nextActionAt' && sortDirection === 'asc')
  const isAllLeadsQueue = !assigneeFilter && !statusFilter

  const showAllLeads = () => {
    setAssigneeFilter('')
    setStatusFilter('')
    setOffset(0)
  }
  const showMySdrQueue = () => {
    if (!currentUserId) return
    setAssigneeFilter(currentUserId)
    setStatusFilter('queued')
    setSortBy('nextActionAt')
    setSortDirection('asc')
    setOffset(0)
  }

  const reviewSdrReadiness = async (lead: LeadDto) => {
    setReadinessLead(lead); setReadiness(null); setReadinessError(false); setReadinessLoading(true)
    try { setReadiness(await api.leads.sdrReadiness(lead.id)) }
    catch { setReadinessError(true) }
    finally { setReadinessLoading(false) }
  }
  const runReadinessAction = (action: 'contacts' | 'channels' | 'assistant') => {
    const lead = readinessLead
    setReadinessLead(null)
    setReadiness(null)
    if (action === 'contacts' && lead) void openContacts(lead)
    if (action === 'channels') navigate('/settings/channels')
    if (action === 'assistant') navigate('/settings/assistant')
  }
  const loadSdrPreview = async (offset = 0, channelId = sdrPreviewChannelId) => {
    setSdrPreviewLoading(true); setSdrPreviewError(false); setBulkApproveMessage(null)
    try { setSdrPreview(await api.leads.sdrPreview({ channelId: channelId || undefined, businessLineId: businessLineFilter || undefined, limit: SDR_PREVIEW_PAGE_SIZE, offset })) }
    catch { setSdrPreviewError(true) }
    finally { setSdrPreviewLoading(false) }
  }
  const submitBulkApprove = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!sdrPreview || bulkApproveLoading) return
    const basis = CONTACT_OUTREACH_BASIS_VALUES.find((v) => v === bulkApproveBasis)
    if (!basis || bulkApproveEvidence.trim().length < 3) return
    const leadIds = sdrPreview.leads.map((lead) => lead.leadId)
    setBulkApproveLoading(true); setBulkApproveMessage(null)
    try {
      const results = await api.leads.bulkApproveForSdr({ leadIds, outreachBasis: basis, outreachEvidence: bulkApproveEvidence.trim() })
      const approved = results.filter((r) => r.outcome === 'approved').length
      const skipped = results.filter((r) => r.outcome === 'already_ready').length
      const noContact = results.filter((r) => r.outcome === 'no_eligible_contact').length
      const invalid = results.filter((r) => r.outcome === 'invalid_status').length
      setBulkApproveMessage({ kind: 'success', text: t('sdrPreview.bulkApprove.success', { approved, skipped, noContact, invalid }) })
      setBulkApproveBasis(''); setBulkApproveEvidence('')
      void loadSdrPreview(sdrPreview.pagination.offset)
    } catch { setBulkApproveMessage({ kind: 'error', text: t('sdrPreview.bulkApprove.failed') }) }
    finally { setBulkApproveLoading(false) }
  }
  const openSdrPreview = async () => {
    setSdrPreviewOpen(true); setSdrPreview(null); setSdrPreviewError(false); setSdrPreviewLoading(true)
    try {
      const channels = await api.leads.sdrPreviewChannels()
      const visibleChannels = businessLineFilter ? channels.filter((channel) => channel.businessLineId === businessLineFilter) : channels
      const defaultChannelId = visibleChannels.find((channel) => channel.isActive && channel.isConfigured)?.id ?? ''
      setSdrPreviewChannels(visibleChannels); setSdrPreviewChannelId(defaultChannelId)
      setSdrPreview(await api.leads.sdrPreview({ channelId: defaultChannelId || undefined, businessLineId: businessLineFilter || undefined, limit: SDR_PREVIEW_PAGE_SIZE, offset: 0 }))
    } catch { setSdrPreviewError(true) }
    finally { setSdrPreviewLoading(false) }
  }
  const preferredManualOutreachChannel = (channels: ChannelDto[], businessLineId: string | null) => {
    const available = channels.filter((channel) => isManualOutreachChannel(channel, businessLineId))
    return available.find((channel) => channel.activityOwnerUserId === currentUserId) ?? available[0]
  }
  const renderManualFirstContact = (lead: LeadDto, businessLineName: string, contactName: string | null | undefined, channel?: ChannelDto) => {
    const configuredTemplate = channel?.outboundAssistantProfileId ? selectFirstContactTemplate(channel.outboundAssistantFirstContactMessages, lead.id) : undefined
    if (configuredTemplate && isFirstContactTemplateUsable(configuredTemplate)) {
      return renderFirstContactMessage(configuredTemplate, lead, businessLineName, contactName ?? undefined)
    }
    if (!channel || channel.outboundAssistantProfileId) {
      return t('leads.startConversationTeamTemplate', { company: lead.accountName, businessLine: businessLineName })
    }
    return renderFirstContactMessage(MANUAL_FIRST_CONTACT_TEMPLATE, lead, businessLineName, contactName ?? undefined, currentUserName)
  }
  const openStartConversation = async (lead: LeadDto, displayPhone?: string) => {
    if (sendingFirstMessageLeadId === lead.id) return
    setSendingFirstMessageLeadId(lead.id)
    setStartConversationLoading(true)
    setStartConversationError('')
    setConfirmAssignedLeadSend(false)
    try {
      const [channels, contacts] = await Promise.all([api.inbox.channels(), api.leads.contacts(lead.id)])
      const available = channels.filter((channel) => isManualOutreachChannel(channel, lead.businessLineId))
      if (!available.length) { notifySystemAlert(SYSTEM_ALERT_KIND.warning, t('leads.startConversationNoChannels')); return }
      const channel = preferredManualOutreachChannel(channels, lead.businessLineId) ?? available[0]
      const usableContacts = contacts.filter((contact) => { const digits = contact.phone?.replace(/\D/g, '') ?? ''; return digits.length >= 8 && digits.length <= 15 && digits[0] !== '0' && !isBrazilianLandline(digits) })
      let selectedContact: LeadContactDto | undefined
      if (displayPhone) { const displayDigits = displayPhone.replace(/\D/g, ''); selectedContact = usableContacts.find((c) => c.phone?.replace(/\D/g, '') === displayDigits) }
      if (!selectedContact) { selectedContact = usableContacts.find((c) => c.isPrimary) ?? usableContacts[0] }
      if (!selectedContact && displayPhone && isBrazilianLandline(displayPhone.replace(/\D/g, ''))) { notifySystemAlert(SYSTEM_ALERT_KIND.warning, t('leads.startConversationPhoneLandline')); return }
      if (!selectedContact && !displayPhone) { await openContacts(lead); setContactsGuidance(t('leads.startConversationContactSetup')); return }
      const needsPreparedCompanyName = lead.accountName.length > 50
      const preparedName = needsPreparedCompanyName ? await api.leads.prepareOutreachCompanyName(lead.id).then((result) => result.shortName) : lead.accountName
      const preparedLead = { ...lead, accountName: preparedName }
      setStartConversationChannels(available)
      setStartConversationContacts(usableContacts)
      setStartConversationContactId(selectedContact?.id ?? 'company-phone')
      setStartConversationCompanyPhone(selectedContact ? '' : displayPhone ?? '')
      setStartConversationCompanyContact(null)
      setStartConversationCompanyContactName(selectedContact ? '' : lead.contactName?.trim() || lead.accountName)
      setStartConversationCompanyName(preparedName)
      setStartConversationChannelId(channel.id)
      setStartConversationIdempotencyKey(crypto.randomUUID())
      setStartConversationMessageEdited(false)
      setStartConversationHasTemplate(true)
      setStartConversationMessage(renderManualFirstContact(preparedLead, channel.businessLineName ?? businessLines.find((line) => line.id === lead.businessLineId)?.name ?? '', selectedContact?.name ?? lead.contactName, channel))
      setStartConversationPhoneCheck(null)
      setStartConversationLead(preparedLead)
    } catch (cause) {
      const messageKey = cause instanceof ApiError && cause.code === 'LEAD_COMPANY_NAME_PREPARATION_FAILED' ? 'leads.startConversationCompanyNameFailed' : 'leads.startConversationLoadFailed'
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t(messageKey))
    } finally {
      setStartConversationLoading(false)
      setSendingFirstMessageLeadId(null)
    }
  }
  const sendFirstMessage = async (lead: LeadDto, leadContactId: string, channelId: string, bodyText: string, idempotencyKey: string, showInlineError: boolean): Promise<boolean> => {
    if (!leadContactId || !channelId || !bodyText.trim()) return false
    setStartConversationLoading(true); setStartConversationError('')
    const channel = startConversationChannels.find((item) => item.id === channelId)
    const recipientPhone = startConversationContacts.find((contact) => contact.id === leadContactId)?.phone ?? startConversationCompanyContact?.phone ?? startConversationCompanyPhone ?? lead.phone ?? ''
    const deliveryContext = { recipient: recipientPhone || t('leads.startConversationSelectedContact'), sender: channel?.phoneNumber ?? channel?.displayName ?? t('leads.startConversationSelectedNumber') }
    try {
      const result = await api.inbox.sendLeadFirstMessage({ leadId: lead.id, leadContactId, channelId, bodyText, idempotencyKey })
      const deliveryState = result.message.deliveryState
      notifySystemAlert(deliveryState === 'failed' ? SYSTEM_ALERT_KIND.error : deliveryState === 'unknown' ? SYSTEM_ALERT_KIND.warning : SYSTEM_ALERT_KIND.info, deliveryState === 'failed' ? t('leads.startConversationDeliveryFailed', deliveryContext) : deliveryState === 'unknown' ? t('leads.startConversationDeliveryUnknown', deliveryContext) : t('leads.startConversationSent', deliveryContext))
      setStartConversationLead(null); setRefreshVersion((version) => version + 1); onOpenInbox(result.conversationId)
      return true
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : ''
      const ownerName = cause instanceof ApiError && typeof cause.data.ownerName === 'string' && cause.data.ownerName.trim() ? cause.data.ownerName.trim() : t('leads.unknownAssignee')
      const message = code === 'LEAD_CONTACT_OUTREACH_BLOCKED' ? t('leads.startConversationBlocked')
        : code === 'LEAD_CONVERSATION_OWNED_BY_ANOTHER_USER' ? t('leads.startConversationOwnedByAnotherUser', { name: ownerName })
          : code === 'LEAD_CONVERSATION_TARGET_NOT_FOUND' ? t('leads.startConversationTargetUnavailable')
            : code === 'LEAD_OUTREACH_PERMISSION_REQUIRED' ? t('leads.startConversationPermissionFailed')
              : code === 'LEAD_NOT_READY_FOR_OUTREACH' || code === 'LEAD_OUTREACH_RESERVED' ? t('leads.startConversationNotReady')
                : code === 'LEAD_CONVERSATION_CHANNEL_UNAVAILABLE' || code === 'CHANNEL_UNAVAILABLE' ? t('leads.startConversationChannelUnavailable', deliveryContext)
                  : code === 'CHANNEL_CREDENTIALS_MISSING' ? t('leads.startConversationChannelCredentialsMissing', deliveryContext)
                    : code === 'CHANNEL_DAILY_MESSAGE_LIMIT_REACHED' ? t('leads.startConversationDailyLimitReached', deliveryContext)
                      : code === 'CHANNEL_CONNECTION_UNAVAILABLE' ? t('leads.startConversationChannelDisconnected', deliveryContext)
                        : code === 'WHATSAPP_CONTACT_BLOCKED' ? t('leads.startConversationWhatsappBlocked')
                          : code === 'RECIPIENT_PHONE_MISSING' ? t('leads.startConversationNeedsPhone')
                            : code === 'RECIPIENT_PHONE_LANDLINE' ? t('leads.startConversationPhoneLandline')
                              : t('leads.startConversationFailed', deliveryContext)
      if (showInlineError) setStartConversationError(message)
      else notifySystemAlert(SYSTEM_ALERT_KIND.error, message)
      return false
    } finally { setStartConversationLoading(false) }
  }
  const sendStartConversationMessage = async (showInlineError = true): Promise<boolean> => {
    if (!startConversationLead) return false
    if (startConversationPhoneCheck?.key !== startConversationPhoneCheckKey || startConversationPhoneCheck.status !== 'available') {
      setStartConversationError(startConversationPhoneCheck?.status === 'not-whatsapp' ? t('leads.startConversationNumberNoWhatsapp') : t('leads.startConversationNumberCheckFailed', { recipient: selectedStartConversationPhone || t('leads.startConversationSelectedContact'), sender: startConversationChannels.find((channel) => channel.id === startConversationChannelId)?.phoneNumber ?? t('leads.startConversationSelectedNumber') }))
      return false
    }
    if (startConversationContactId === 'company-phone' && startConversationCompanyPhone) {
      setStartConversationLoading(true)
      setStartConversationError('')
      let companyContact = startConversationCompanyContact
      try {
        if (!companyContact) {
          companyContact = await api.leads.addContact(startConversationLead.id, { name: startConversationCompanyContactName.trim() || startConversationLead.accountName, email: '', phone: startConversationCompanyPhone, jobTitle: '', isInterested: false, referralNote: '', notes: '' })
        }
        if (companyContact.outreachDecision === CONTACT_OUTREACH_DECISION.blocked) {
          setStartConversationLoading(false)
          setStartConversationError(t('leads.startConversationBlocked'))
          return false
        }
        if (companyContact.outreachDecision !== CONTACT_OUTREACH_DECISION.approved) {
          companyContact = await api.leads.reviewContactOutreach(startConversationLead.id, companyContact.id, { decision: CONTACT_OUTREACH_DECISION.approved, basis: CONTACT_OUTREACH_BASIS.organizationPolicy, evidence: t('leads.startConversationPreapprovedEvidence') })
        }
        setStartConversationCompanyContact(companyContact)
      } catch (cause) {
        setStartConversationLoading(false)
        setStartConversationError(cause instanceof ApiError && cause.code === LEAD_CONTACT_ERROR_CODE.duplicate ? t('leads.startConversationCompanyContactDuplicate') : t('leads.startConversationCompanyContactFailed'))
        return false
      }
      setStartConversationLoading(false)
      return sendFirstMessage(startConversationLead, companyContact.id, startConversationChannelId, startConversationMessage, startConversationIdempotencyKey, showInlineError)
    }
    let selectedContact = startConversationContacts.find((contact) => contact.id === startConversationContactId)
    if (!selectedContact) {
      setStartConversationError(t('leads.startConversationSelectContact'))
      return false
    }
    if (selectedContact?.outreachDecision === CONTACT_OUTREACH_DECISION.blocked) return false
    if (selectedContact?.outreachDecision !== CONTACT_OUTREACH_DECISION.approved) {
      setStartConversationLoading(true)
      try {
        const approvedContact = await api.leads.reviewContactOutreach(startConversationLead.id, selectedContact.id, { decision: CONTACT_OUTREACH_DECISION.approved, basis: CONTACT_OUTREACH_BASIS.organizationPolicy, evidence: t('leads.startConversationPreapprovedEvidence') })
        selectedContact = approvedContact
        setStartConversationContacts((contacts) => contacts.map((contact) => contact.id === approvedContact.id ? approvedContact : contact))
      } catch {
        setStartConversationLoading(false)
        setStartConversationError(t('leads.startConversationPermissionFailed'))
        return false
      }
      setStartConversationLoading(false)
    }
    return sendFirstMessage(startConversationLead, startConversationContactId, startConversationChannelId, startConversationMessage, startConversationIdempotencyKey, showInlineError)
  }
  const startConversation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (startConversationLead?.assignedToUserId) { setConfirmAssignedLeadSend(true); return }
    void sendStartConversationMessage()
  }
  const changeStartConversationChannel = (channelId: string) => {
    setStartConversationChannelId(channelId)
    setStartConversationError('')
    const channel = startConversationChannels.find((item) => item.id === channelId)
    if (startConversationLead && !startConversationMessageEdited) {
      setStartConversationHasTemplate(true)
      const selectedContact = startConversationContacts.find((contact) => contact.id === startConversationContactId)
      setStartConversationMessage(renderManualFirstContact({ ...startConversationLead, accountName: startConversationCompanyName || startConversationLead.accountName }, channel?.businessLineName ?? businessLines.find((line) => line.id === startConversationLead.businessLineId)?.name ?? '', selectedContact?.name ?? (startConversationContactId === 'company-phone' ? startConversationCompanyContactName : startConversationLead.contactName), channel))
    }
  }
  const changeStartConversationContact = (leadContactId: string) => {
    setStartConversationContactId(leadContactId)
    setStartConversationError('')
    const contact = startConversationContacts.find((item) => item.id === leadContactId)
    const channel = startConversationChannels.find((item) => item.id === startConversationChannelId)
    if (startConversationLead && !startConversationMessageEdited) {
      setStartConversationHasTemplate(true)
      setStartConversationMessage(renderManualFirstContact({ ...startConversationLead, accountName: startConversationCompanyName || startConversationLead.accountName }, channel?.businessLineName ?? businessLines.find((line) => line.id === startConversationLead.businessLineId)?.name ?? '', contact?.name ?? (leadContactId === 'company-phone' ? startConversationCompanyContactName : startConversationLead.contactName), channel))
    }
  }
  const selectedStartConversationPhone = startConversationContactId === 'company-phone' ? startConversationCompanyPhone : startConversationContacts.find((contact) => contact.id === startConversationContactId)?.phone ?? ''
  const startConversationPhoneCheckKey = `${startConversationChannelId}:${startConversationContactId}:${selectedStartConversationPhone}`
  useEffect(() => {
    if (!startConversationLead || !startConversationChannelId || !startConversationContactId || !selectedStartConversationPhone) { setStartConversationPhoneCheck(null); return }
    let active = true
    const key = startConversationPhoneCheckKey
    setStartConversationPhoneCheck({ key, status: 'checking' })
    void api.channels.checkWhatsappNumber(startConversationChannelId, selectedStartConversationPhone).then((result) => {
      if (active) setStartConversationPhoneCheck({ key, status: result.exists ? 'available' : 'not-whatsapp' })
    }).catch(() => { if (active) setStartConversationPhoneCheck({ key, status: 'failed' }) })
    return () => { active = false }
  }, [startConversationLead, startConversationChannelId, startConversationContactId, selectedStartConversationPhone, startConversationPhoneCheckKey, startConversationPhoneCheckAttempt])
  useEffect(() => { if (initialSearch) { setQuery(initialSearch); setSearch(initialSearch); setOffset(0) } }, [initialSearch])

  useEffect(() => {
    const timeout = window.setTimeout(() => { setSearch(query); setOffset(0) }, 250)
    return () => window.clearTimeout(timeout)
  }, [query])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    if (studentRangeInvalid) { setLeads([]); setTotal(0); setHasNextPage(false); setLoading(false); return () => { active = false } }
    api.leads.listPage({ businessLineId: businessLineFilter || undefined, status: statusFilter || undefined, source: sourceFilter || undefined, assignedToUserId: assigneeFilter || undefined, segmentId: segmentFilter || undefined, marketSegment: ACCOUNT_MARKET_SEGMENTS.find((segment) => segment === marketFilter), withoutMarketSegment: marketFilter === ACCOUNT_MARKET_FILTER.unclassified || undefined, studentCountMin: studentCountMin ?? undefined, studentCountMax: studentCountMax ?? undefined, city: cityFilter.trim() || undefined, state: stateFilter.trim() || undefined, search: search || undefined, sortBy, sortDirection, limit: pageSize, offset })
      .then((result) => { if (active) { setLeads(result.data); setTotal(result.pagination.total); setHasNextPage(result.pagination.hasNextPage); setLastRefreshedAt(new Date()) } })
      .catch(() => { if (active) setError(t('errors.loadLeads')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [businessLineFilter, statusFilter, sourceFilter, assigneeFilter, segmentFilter, marketFilter, studentCountMin, studentCountMax, cityFilter, stateFilter, studentRangeInvalid, search, sortBy, sortDirection, pageSize, offset, refreshVersion, t])

  useEffect(() => { api.leads.assignees().then(setAssignees).catch(() => setAssignees(null)) }, [])
  useEffect(() => { api.accounts.segments().then(setSegments).catch(() => setSegments([])) }, [])
  useEffect(() => {
    let active = true
    api.inbox.channels().then((channels) => { if (active) setManualOutreachChannels(channels) }).catch(() => { if (active) setManualOutreachChannels([]) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    let active = true
    api.locations.states().then((result) => { if (active) setStates(result) }).catch(() => { if (active) setStatesFailed(true) }).finally(() => { if (active) setStatesLoading(false) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    let active = true
    const stateIsKnown = states.some((state) => state.code === stateFilter)
    setCityFilter('')
    setCities([])
    setCitiesFailed(false)
    if (!stateIsKnown) { setCitiesLoading(false); return () => { active = false } }
    setCitiesLoading(true)
    api.locations.cities(stateFilter).then((result) => { if (active) setCities(result) }).catch(() => { if (active) setCitiesFailed(true) }).finally(() => { if (active) setCitiesLoading(false) })
    return () => { active = false }
  }, [stateFilter, states])
  useEffect(() => {
    if (businessLinesProp) return
    let active = true
    api.businessLines.list().then((result) => {
      if (!active) return
      const lines = result.data.filter((line) => line.status === 'active')
      setBusinessLinesFetched(lines)
    }).catch(() => { if (active) setBusinessLinesFetched([]) })
    return () => { active = false }
  }, [businessLinesProp])
  useEffect(() => {
    setForm((current) => ({ ...current, businessLineId: businessLines.some((line) => line.id === globalBusinessLineId) ? globalBusinessLineId : businessLines.some((line) => line.id === current.businessLineId) ? current.businessLineId : businessLines.find((line) => line.isDefault)?.id ?? businessLines[0]?.id ?? '' }))
  }, [businessLines, globalBusinessLineId])

  const updateLeadForm = (update: Partial<CreateLeadInput>) => {
    setForm((current) => ({ ...current, ...update }))
    setDuplicateCandidates(null)
    setDuplicateOverrideReason('')
  }

  const saveLead = async (overrideReason?: string) => {
    setSaving(true)
    setError('')
    try {
      await api.leads.create({ ...form, duplicateOverrideReason: overrideReason })
      setForm({ businessLineId: form.businessLineId, accountName: '', contactName: '', email: '', phone: '', source: 'manual' })
      setDuplicateCandidates(null)
      setDuplicateOverrideReason('')
      setShowForm(false)
      setOffset(0)
      setRefreshVersion((version) => version + 1)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('leads.createSucceeded'))
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'LEAD_POSSIBLE_DUPLICATES') {
        try { const result = await api.leads.checkDuplicates(form); if (result.candidates.length) { setDuplicateCandidates(result.candidates); setError('') } else notifySystemAlert(SYSTEM_ALERT_KIND.error, t('errors.saveLead')) }
        catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('leadDuplicateReview.checkFailed')) }
      } else notifySystemAlert(SYSTEM_ALERT_KIND.error, t('errors.saveLead'))
    }
    finally { setSaving(false) }
  }

  const createLead = async (event: React.FormEvent) => {
    event.preventDefault()
    setCheckingDuplicates(true)
    setError('')
    try {
      const result = await api.leads.checkDuplicates(form)
      if (result.candidates.length) { setDuplicateCandidates(result.candidates); setDuplicateOverrideReason(''); return }
      await saveLead()
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('leadDuplicateReview.checkFailed')) }
    finally { setCheckingDuplicates(false) }
  }

  const openContacts = async (lead: LeadDto) => {
    const requestId = contactsRequestId.current + 1
    contactsRequestId.current = requestId
    setActiveContactsTab(LEAD_CONTACT_MODAL_TAB.contacts)
    setContactsLead(lead)
    setLeadContacts([])
    setContactsError('')
    setContactsGuidance('')
    setQualificationFacts(null)
    setQualificationFactsError('')
    setQualificationSuggestions([])
    setQualificationSuggestionsGenerated(false)
    setQualificationSuggestionsError('')
    setQualificationConversationMissing(false)
    setQualificationFactsOffset(LEAD_QUALIFICATION_FACT_LIMITS.offsetStart)
    setQualificationFactForm(defaultQualificationFactForm)
    setAccountContacts(null)
    setAccountContactsError('')
    setAccountContactsOffset(LEAD_ACCOUNT_CONTACT_LIMITS.offsetStart)
    setContactsLoading(true)
    setQualificationFactsLoading(true)
    setAccountContactsLoading(true)
    const [contactsResult, factsResult, accountContactsResult] = await Promise.allSettled([
      api.leads.contacts(lead.id),
      api.leads.qualificationFacts(lead.id, { limit: LEAD_QUALIFICATION_FACT_LIMITS.pageSize, offset: LEAD_QUALIFICATION_FACT_LIMITS.offsetStart }),
      api.leads.accountContacts(lead.id, { limit: LEAD_ACCOUNT_CONTACT_LIMITS.pageSize, offset: LEAD_ACCOUNT_CONTACT_LIMITS.offsetStart }),
    ])
    if (contactsRequestId.current !== requestId) return
    if (contactsResult.status === ASYNC_RESULT_STATUS.fulfilled) setLeadContacts(contactsResult.value)
    else setContactsError(t('leadContacts.loadFailed'))
    if (factsResult.status === ASYNC_RESULT_STATUS.fulfilled) setQualificationFacts(factsResult.value)
    else setQualificationFactsError(t('leadQualification.loadFailed'))
    if (accountContactsResult.status === ASYNC_RESULT_STATUS.fulfilled) setAccountContacts(accountContactsResult.value)
    else setAccountContactsError(t('leadContacts.accountContactsLoadFailed'))
    setContactsLoading(false)
    setQualificationFactsLoading(false)
    setAccountContactsLoading(false)
  }
  const loadAccountContacts = async (leadId: string, nextOffset: number) => {
    setAccountContactsLoading(true)
    setAccountContactsError('')
    try {
      setAccountContacts(await api.leads.accountContacts(leadId, { limit: LEAD_ACCOUNT_CONTACT_LIMITS.pageSize, offset: nextOffset }))
      setAccountContactsOffset(nextOffset)
    } catch { setAccountContactsError(t('leadContacts.accountContactsLoadFailed')) }
    finally { setAccountContactsLoading(false) }
  }
  const linkAccountContact = async (personId: string) => {
    if (!contactsLead) return
    setLinkingAccountContactId(personId)
    setContactsError('')
    try {
      const contact = await api.leads.linkAccountContact(contactsLead.id, personId)
      setLeadContacts((current) => [...current, contact].sort((left, right) => left.isPrimary === right.isPrimary ? left.name.localeCompare(right.name, i18n.language) : left.isPrimary ? LEAD_CONTACT_PRIMARY_SORT_ORDER.primaryFirst : LEAD_CONTACT_PRIMARY_SORT_ORDER.secondaryFirst))
      await loadAccountContacts(contactsLead.id, LEAD_ACCOUNT_CONTACT_LIMITS.offsetStart)
    } catch (caught) {
      setContactsError(caught instanceof ApiError && caught.code === LEAD_CONTACT_ERROR_CODE.unavailable ? t('leadContacts.accountContactUnavailable') : caught instanceof ApiError && caught.code === LEAD_CONTACT_ERROR_CODE.alreadyLinked ? t('leadContacts.accountContactAlreadyLinked') : t('leadContacts.accountContactLinkFailed'))
    } finally { setLinkingAccountContactId('') }
  }
  const loadQualificationFacts = async (leadId: string, nextOffset: number) => {
    setQualificationFactsLoading(true)
    setQualificationFactsError('')
    try {
      setQualificationFacts(await api.leads.qualificationFacts(leadId, { limit: LEAD_QUALIFICATION_FACT_LIMITS.pageSize, offset: nextOffset }))
      setQualificationFactsOffset(nextOffset)
    } catch { setQualificationFactsError(t('leadQualification.loadFailed')) }
    finally { setQualificationFactsLoading(false) }
  }
  const generateQualificationSuggestions = async () => {
    if (!contactsLead) return
    setQualificationSuggestionsLoading(true)
    setQualificationSuggestionsError('')
    setQualificationSuggestions([])
    try {
      setQualificationSuggestions(await api.leads.suggestQualificationFacts(contactsLead.id))
      setQualificationSuggestionsGenerated(true)
    }
    catch (error) {
      if (error instanceof ApiError && error.code === LEAD_QUALIFICATION_SUGGESTION_ERROR_CODE.noConversation) {
        setQualificationConversationMissing(true)
      } else setQualificationSuggestionsError(error instanceof ApiError && error.code === LEAD_QUALIFICATION_SUGGESTION_ERROR_CODE.assistantUnavailable
          ? t('leadQualification.assistantUnavailable')
          : t('leadQualification.suggestionsFailed'))
    } finally { setQualificationSuggestionsLoading(false) }
  }
  const acceptQualificationSuggestion = async (suggestion: QualificationSuggestionDto) => {
    if (!contactsLead) return
    const key = qualificationSuggestionKey(suggestion)
    setSavingQualificationSuggestionKey(key)
    setQualificationFactsError('')
    try {
      await api.leads.addQualificationFact(contactsLead.id, { factKey: suggestion.factKey, value: suggestion.value, state: suggestion.state, source: LEAD_QUALIFICATION_FACT_SOURCE.conversation, evidence: suggestion.evidence, sourceMessageId: suggestion.sourceMessageId, confidence: suggestion.confidence })
      setQualificationSuggestions((current) => current.filter((item) => qualificationSuggestionKey(item) !== key))
      await loadQualificationFacts(contactsLead.id, LEAD_QUALIFICATION_FACT_LIMITS.offsetStart)
    } catch { setQualificationFactsError(t('leadQualification.saveFailed')) }
    finally { setSavingQualificationSuggestionKey('') }
  }
  const saveQualificationFact = async (event: FormEvent) => {
    event.preventDefault()
    if (!contactsLead) return
    setQualificationFactsSaving(true)
    setQualificationFactsError('')
    const valueIsNotApplicable = qualificationFactForm.state === LEAD_QUALIFICATION_FACT_STATE.unknown || qualificationFactForm.state === LEAD_QUALIFICATION_FACT_STATE.notApplicable
    const payload: CreateQualificationFactInput = { ...qualificationFactForm, value: valueIsNotApplicable ? null : qualificationFactForm.value?.trim() ?? '', evidence: qualificationFactForm.evidence?.trim() || null }
    try {
      await api.leads.addQualificationFact(contactsLead.id, payload)
      setQualificationFactForm(defaultQualificationFactForm)
      await loadQualificationFacts(contactsLead.id, LEAD_QUALIFICATION_FACT_LIMITS.offsetStart)
    } catch { setQualificationFactsError(t('leadQualification.saveFailed')) }
    finally { setQualificationFactsSaving(false) }
  }
  const saveContact = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!contactsLead) return
    setContactsSaving(true)
    setContactsError('')
    try {
      await api.leads.addContact(contactsLead.id, contactForm)
      setLeadContacts(await api.leads.contacts(contactsLead.id))
      setContactForm({ name: '', email: '', phone: '', jobTitle: '', isInterested: false, referralNote: '', notes: '' })
      setRefreshVersion((version) => version + 1)
    } catch (caught) {
      setContactsError(caught instanceof ApiError && caught.code === LEAD_CONTACT_ERROR_CODE.duplicate ? t('leadContacts.duplicate') : caught instanceof ApiError && caught.code === LEAD_CONTACT_ERROR_CODE.ambiguousAccountMatch ? t('leadContacts.ambiguousAccountMatch') : t('leadContacts.saveFailed'))
    } finally { setContactsSaving(false) }
  }
  const updateContactInterest = async (contact: LeadContactDto, isInterested: boolean) => {
    if (!contactsLead) return
    setContactsError('')
    try {
      const updated = await api.leads.updateContact(contactsLead.id, contact.id, isInterested)
      setLeadContacts((current) => current.map((item) => item.id === updated.id ? { ...item, isInterested: updated.isInterested } : item))
    } catch { setContactsError(t('leadContacts.updateFailed')) }
  }
  const makePrimaryContact = async (contact: LeadContactDto) => {
    if (!contactsLead) return
    setContactsError('')
    try {
      const updated = await api.leads.setPrimaryContact(contactsLead.id, contact.id)
      setLeadContacts((current) => current.map((item) => ({ ...item, isPrimary: item.id === updated.id })))
      setRefreshVersion((version) => version + 1)
    } catch { setContactsError(t('leadContacts.updateFailed')) }
  }

  const updateOutreachDraft = (contact: LeadContactDto, update: Partial<OutreachDraft>) => {
    setOutreachDrafts((current) => {
      const previous = current[contact.id] ?? { decision: contact.outreachDecision, basis: contact.outreachBasis ?? '', evidence: contact.outreachEvidence ?? '' }
      return { ...current, [contact.id]: { ...previous, ...update } }
    })
  }
  const saveContactOutreachReview = async (contact: LeadContactDto) => {
    if (!contactsLead) return
    const draft = outreachDrafts[contact.id] ?? { decision: contact.outreachDecision, basis: contact.outreachBasis ?? '', evidence: contact.outreachEvidence ?? '' }
    if (draft.decision !== CONTACT_OUTREACH_DECISION.pending && (!draft.basis || draft.evidence.trim().length < 3)) return
    const basis = CONTACT_OUTREACH_BASIS_VALUES.find((value) => value === draft.basis)
    setOutreachSavingContactId(contact.id); setContactsError('')
    try {
      if (draft.decision === CONTACT_OUTREACH_DECISION.pending) await api.leads.reviewContactOutreach(contactsLead.id, contact.id, { decision: CONTACT_OUTREACH_DECISION.pending })
      else if (draft.decision === CONTACT_OUTREACH_DECISION.approved && basis) await api.leads.reviewContactOutreach(contactsLead.id, contact.id, { decision: CONTACT_OUTREACH_DECISION.approved, basis, evidence: draft.evidence.trim() })
      else if (basis) await api.leads.reviewContactOutreach(contactsLead.id, contact.id, { decision: CONTACT_OUTREACH_DECISION.blocked, basis, evidence: draft.evidence.trim() })
      setLeadContacts(await api.leads.contacts(contactsLead.id))
      setOutreachDrafts((current) => { const next = { ...current }; delete next[contact.id]; return next })
      setRefreshVersion((version) => version + 1)
    } catch { setContactsError(t('contactOutreach.saveFailed')) }
    finally { setOutreachSavingContactId(null) }
  }

  const openEnrollModal = async (lead: LeadDto) => {
    setEnrollLead(lead); setEnrollSequences([]); setEnrollSequenceId(''); setEnrollError(''); setEnrollLoading(true)
    try { setEnrollSequences(await api.followUps.listSequences()) }
    catch { setEnrollError(t('followUpSequences.enrollLoadFailed')) }
    finally { setEnrollLoading(false) }
  }
  const submitEnrollment = async (event: FormEvent) => {
    event.preventDefault()
    if (!enrollLead || !enrollSequenceId) return
    setEnrollSaving(true); setEnrollError('')
    try {
      await api.followUps.enrollLead({ sequenceId: enrollSequenceId, leadId: enrollLead.id })
      setEnrollLead(null)
    } catch { setEnrollError(t('followUpSequences.enrollFailed')) }
    finally { setEnrollSaving(false) }
  }

  const columns: DataTableColumn<LeadDto, LeadSortBy>[] = [
    { id: 'accountName', label: t('accounts.columns.account'), className: 'lead-account-column', render: (lead) => <><strong>{lead.accountName}</strong><small className="lead-account-profile">{lead.accountMarketSegment ? t(`accountProfileFields.marketSegments.${lead.accountMarketSegment}`) : t('accountProfileFields.unclassifiedMarketSegment')}{lead.accountStudentCount !== null && <span>{t('accountProfileFields.studentsShort', { count: new Intl.NumberFormat(i18n.language).format(lead.accountStudentCount) })}</span>}</small></> },
    { id: 'contactName', label: t('leads.contactName'), className: 'lead-contact-column', render: (lead) => <span className="lead-contact-name">{lead.contactName?.trim() || t('leadContacts.noPrimary')}</span> },
    { id: 'channel', label: t('leads.channel'), render: (lead) => { const candidates = [lead.phone, lead.accountPhone].filter((phone): phone is string => Boolean(phone?.trim())); const phone = candidates.find((candidate) => { const digits = candidate.replace(/\D/g, ''); return digits.length >= 8 && digits.length <= 15 && digits[0] !== '0' }) ?? candidates[0]; const digits = phone?.replace(/\D/g, '') ?? ''; if (phone) { if (digits.length < 8 || digits.length > 15 || digits[0] === '0') return phone; const businessLine = businessLines.find((line) => line.id === lead.businessLineId)?.name ?? ''; const channel = preferredManualOutreachChannel(manualOutreachChannels, lead.businessLineId); const message = renderManualFirstContact(lead, channel?.businessLineName ?? businessLine, lead.contactName, channel); return <a className="lead-whatsapp-link" href={`https://wa.me/${digits}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" aria-label={t('leads.openWhatsappFor', { phone })}><WhatsAppMark size={15} />{phone}</a> } return lead.email ?? '—' } },
    { id: 'segment', label: t('accounts.columns.segment'), render: (lead) => lead.accountSegmentName ?? t('accounts.unsegmented') },
    { id: 'status', label: t('common.status'), render: (lead) => <span className={`lead-status-value status-${lead.status}`}>{t(`leadStatuses.${lead.status}`)}</span> },
    { id: 'assignedTo', label: t('leadAssignment.assignee'), render: (lead) => <span className="lead-assignee-value">{lead.assignedToName ?? t('leadAssignment.unassigned')}</span> },
    { id: 'nextActionAt', label: t('leads.nextAction'), className: 'lead-next-action-column', render: (lead) => { const overdue = Boolean(lead.nextActionAt && new Date(lead.nextActionAt).getTime() < Date.now()); return lead.nextActionAt ? <span className={`lead-next-action${overdue ? ' is-overdue' : ''}`}><strong>{lead.nextActionTitle ?? t('leads.scheduledAction')}</strong><small className={overdue ? 'is-overdue' : ''}>{overdue ? `${t('leads.overdueAction')} · ` : ''}{formatOperationDateTime(lead.nextActionAt, i18n.language, { dateStyle: 'medium' })}</small></span> : <span className="lead-next-action is-missing">{t('leads.noNextAction')}</span> } },
    { id: 'createdAt', key: 'actions', label: t('accounts.columns.actions'), sortable: false, className: 'lead-actions-column', render: (lead) => { const phoneDigits = lead.phone?.replace(/\D/g, '') ?? ''; const hasUsablePhone = phoneDigits.length >= 8 && phoneDigits.length <= 15 && phoneDigits[0] !== '0'; const sending = sendingFirstMessageLeadId === lead.id; return <div className="lead-row-actions"><IconButton className="lead-start-conversation" disabled={sending} aria-busy={sending} label={t('leads.startConversationFor', { company: lead.accountName })} onClick={() => { const dp = ([lead.phone, lead.accountPhone] as Array<string | null | undefined>).filter((p): p is string => Boolean(p?.trim())).find((p) => { const d = p.replace(/\D/g, ''); return d.length >= 8 && d.length <= 15 && d[0] !== '0' }); void openStartConversation(lead, dp) }}><WhatsAppMark /></IconButton>{hasUsablePhone && <IconButton label={t('leads.openInboxFor', { company: lead.accountName, phone: lead.phone ?? '' })} onClick={() => onSearchInbox(lead.phone ?? '')}><MessageSquareText size={15} /></IconButton>}<IconButton label={t('leadContacts.manage')} onClick={() => void openContacts(lead)}><Users size={15} /></IconButton><IconButton label={t('sdrReadiness.reviewFor', { company: lead.accountName })} onClick={() => void reviewSdrReadiness(lead)}><Bot size={15} /></IconButton><IconButton label={t('followUpSequences.enrollFor', { company: lead.accountName })} onClick={() => void openEnrollModal(lead)}><Repeat2 size={15} /></IconButton>{isPlatformAdmin && <IconButton label={t('leads.deleteAction', { company: lead.accountName })} onClick={() => setLeadToDelete(lead)}><Trash2 size={15} /></IconButton>}</div> } },
  ]

  const filters = <>
    <label className="lead-search"><Search size={15} /><TextField type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('leads.search')} aria-label={t('leads.searchFields')} /></label>
    <label className="lead-filter-label">{t('businessLines.title')}<SelectField value={businessLineFilter} onChange={(event) => { const nextLineId = event.target.value; setBusinessLineFilter(nextLineId); setOffset(0); setSearchParams((current) => { const next = new URLSearchParams(current); if (nextLineId) next.set('businessLineId', nextLineId); else next.delete('businessLineId'); return next }) }}><option value="">{t('businessLines.allLines')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
    <label className="lead-filter-label">{t('common.status')}<SelectField value={statusFilter} onChange={(event) => { const value = parseLeadStatus(event.target.value); setStatusFilter(value ?? ''); setOffset(0) }}><option value="">{t('leads.allStatuses')}</option>{statusOrder.map((status) => <option key={status} value={status}>{t(`leadStatuses.${status}`)}</option>)}</SelectField></label>
    <label className="lead-filter-label">{t('leads.source')}<SelectField value={sourceFilter} onChange={(event) => { setSourceFilter(sourceOrder.find((source) => source === event.target.value) ?? ''); setOffset(0) }}><option value="">{t('leads.allSources')}</option>{sourceOrder.map((source) => <option key={source} value={source}>{t(`leads.sources.${source}`)}</option>)}</SelectField></label>
    <Button type="button" className="text-button lead-more-filters-btn" onClick={() => setShowMoreFilters((v) => { const next = !v; localStorage.setItem('leads_more_filters', next ? '1' : '0'); return next })} aria-expanded={showMoreFilters}><SlidersHorizontal size={13} aria-hidden="true" />{showMoreFilters ? t('common.fewerFilters') : t('common.moreFilters')}{!showMoreFilters && secondaryFilterCount > 0 && <span className="more-filters-badge">{secondaryFilterCount}</span>}</Button>
    {(showMoreFilters || hasSecondaryFilters) && <>
      <label className="lead-filter-label">{t('accounts.columns.segment')}<SelectField value={segmentFilter} onChange={(event) => { setSegmentFilter(event.target.value); setOffset(0) }}><option value="">{t('accounts.allSegments')}</option><option value={ACCOUNT_SEGMENT_FILTER.unassigned}>{t('accounts.unsegmented')}</option>{segments.map((segment) => <option key={segment.id} value={segment.id}>{segment.name}</option>)}</SelectField></label>
      <label className="lead-filter-label">{t('accountProfileFields.marketSegment')}<SelectField value={marketFilter} onChange={(event) => { setMarketFilter(event.target.value); setOffset(0) }}><option value={ACCOUNT_MARKET_FILTER.all}>{t('accountProfileFields.allMarketSegments')}</option><option value={ACCOUNT_MARKET_FILTER.unclassified}>{t('accountProfileFields.unclassifiedMarketSegment')}</option>{ACCOUNT_MARKET_SEGMENTS.map((segment) => <option key={segment} value={segment}>{t(`accountProfileFields.marketSegments.${segment}`)}</option>)}</SelectField></label>
      <label className="lead-filter-label">{t('accountProfileFields.minStudents')}<NumericField mode="integer" min={0} max={10000000} value={studentCountMin} onValueChange={(value) => { setStudentCountMin(value); setOffset(0) }} /></label>
      <label className="lead-filter-label">{t('accountProfileFields.maxStudents')}<NumericField mode="integer" min={0} max={10000000} value={studentCountMax} onValueChange={(value) => { setStudentCountMax(value); setOffset(0) }} /></label>
      <label className="lead-filter-label">{t('leads.state')}{statesFailed ? <TextField value={stateFilter} onChange={(event) => { setStateFilter(event.target.value); setCityFilter(''); setOffset(0) }} maxLength={120} placeholder={t('leads.statePlaceholder')} hint={t('leads.statesLoadFailed')} /> : <SelectField value={stateFilter} disabled={statesLoading || states.length === 0} onChange={(event) => { setStateFilter(event.target.value); setCityFilter(''); setOffset(0) }}><option value="">{t('leads.allStates')}</option>{states.map((state) => <option key={state.code} value={state.code}>{state.name} ({state.code})</option>)}</SelectField>}</label>
      <label className="lead-filter-label">{t('leads.city')}{citiesFailed || statesFailed ? <TextField value={cityFilter} onChange={(event) => { setCityFilter(event.target.value); setOffset(0) }} maxLength={120} placeholder={t('leads.cityPlaceholder')} hint={t('leads.citiesLoadFailed')} /> : <SelectField value={cityFilter} disabled={!stateFilter || citiesLoading || cities.length === 0} onChange={(event) => { setCityFilter(event.target.value); setOffset(0) }}><option value="">{!stateFilter ? t('leads.selectStateForCities') : citiesLoading ? t('leads.citiesLoading') : t('leads.allCities')}</option>{cities.map((city) => <option key={city.id} value={city.name}>{city.name}</option>)}</SelectField>}</label>
      {studentRangeInvalid && <small className="lead-filter-error" role="alert">{t('accountProfileFields.invalidStudentRange')}</small>}
      {assignees && <label className="lead-filter-label">{t('leadAssignment.assignee')}<SelectField value={assigneeFilter} onChange={(event) => { setAssigneeFilter(event.target.value); setOffset(0) }}><option value="">{t('leadAssignment.allAssignees')}</option><option value="unassigned">{t('leadAssignment.unassigned')}</option>{assignees.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</SelectField></label>}
    </>}
    {hasActiveFilters && <Button type="button" className="text-button lead-clear-filters" onClick={clearFilters}><X size={13} aria-hidden="true" />{t('leads.clearFilters')}</Button>}
  </>

  const emptyState = error ? <div><strong>{error}</strong><Button type="button" onClick={() => setRefreshVersion((version) => version + 1)}>{t('platform.retry')}</Button></div> : hasActiveFilters ? <div><strong>{t('leads.noSearchResults')}</strong><p>{t('leads.noSearchHint')}</p><Button className="text-button" onClick={clearFilters}>{t('leads.clearFilters')}</Button></div> : <div><strong>{t('leads.emptyTitle')}</strong><p>{t('leads.emptyHint')}</p><Button className="text-button" onClick={() => setShowForm(true)}>{t('leads.addFirstLead')}</Button></div>

  return <section className="leads-page">
    <header className="leads-heading"><div><p className="eyebrow">{t('leads.eyebrow')}</p><h2>{t('leads.title')}</h2><p className="muted">{t('leads.description')}</p></div>
      <div className="lead-actions"><Button type="button" variant="primary" className="add-lead" disabled={businessLines.length === 0} onClick={() => setShowForm(true)}><Plus size={16} />{t('leads.addLead')}</Button><CampaignsWorkspace onOpenInbox={onOpenInbox} /><Button type="button" onClick={openSdrPreview}><Bot size={16} />{t('sdrPreview.open')}</Button>{lastRefreshedAt && <span className="workspace-last-refreshed" aria-live="polite">{t('common.updatedAt', { time: formatOperationDateTime(lastRefreshedAt, i18n.language, { timeStyle: 'short' }) })}</span>}<Button type="button" className="refresh" onClick={() => setRefreshVersion((version) => version + 1)} aria-label={t('leads.refresh')}><RefreshCw size={16} /></Button></div>
    </header>
    <Tabs className="lead-queue-tabs" role="tablist" aria-label={t('leads.queueViews')} onKeyDown={handleTabListKeyDown}>
      <Button type="button" role="tab" aria-selected={isAllLeadsQueue} tabIndex={isAllLeadsQueue ? 0 : -1} className={isAllLeadsQueue ? 'selected' : ''} onClick={showAllLeads}>{t('leads.allLeadsView')}</Button>
      <Button type="button" role="tab" aria-selected={isMySdrQueue} tabIndex={isMySdrQueue ? 0 : -1} className={isMySdrQueue ? 'selected' : ''} onClick={showMySdrQueue} disabled={!currentUserId}>{t('leads.mySdrQueueView')}</Button>
    </Tabs>
    <Modal open={sdrPreviewOpen} onOpenChange={(open) => { setSdrPreviewOpen(open); if (!open) { setSdrPreview(null); setSdrPreviewError(false); setSdrPreviewChannels([]); setSdrPreviewChannelId(''); setBulkApproveBasis(''); setBulkApproveEvidence(''); setBulkApproveMessage(null) } }} title={t('sdrPreview.title')} description={t('sdrPreview.description')} closeLabel={t('common.close')} className="sdr-preview-modal">
      {sdrPreviewError ? <WorkspaceState kind="error" compact message={t('sdrPreview.loadFailed')}><Button onClick={() => void loadSdrPreview(sdrPreview?.pagination.offset ?? 0)}>{t('sdrPreview.retry')}</Button></WorkspaceState> : sdrPreviewLoading ? <ul className="sdr-preview-list" aria-hidden="true">{Array.from({ length: 4 }, (_, i) => <li key={i} className="sdr-preview-sk-item"><div><span className="skeleton lead-sk-name" style={{ width: `${[72, 85, 65, 78][i]}%` }} /><span className="skeleton lead-sk-sub" style={{ width: `${[55, 68, 60, 50][i]}%` }} /></div><span className="skeleton lead-sk-badge" /></li>)}</ul> : sdrPreview && <>
        <label className="sdr-preview-channel">{t('sdrPreview.channel')}<SelectField value={sdrPreviewChannelId} onChange={(event) => { const channelId = event.target.value; setSdrPreviewChannelId(channelId); void loadSdrPreview(0, channelId) }}><option value="">{t('sdrPreview.chooseChannel')}</option>{sdrPreviewChannels.map((channel) => <option key={channel.id} value={channel.id} disabled={!channel.isActive || !channel.isConfigured}>{channel.displayName}{channel.businessLineName ? ` · ${channel.businessLineName}` : ''} · {channel.phoneNumber} · {t(channel.isActive ? channel.isConfigured ? 'sdrPreview.channelReady' : 'sdrPreview.channelUnconfigured' : 'sdrPreview.channelInactive')}</option>)}</SelectField></label>
        {sdrPreviewChannels.length === 0 && <p className="form-hint">{t('sdrPreview.noChannels')}</p>}
        <div className="sdr-preview-summary"><strong>{t('sdrPreview.pageCount', { count: sdrPreview.leads.length, total: sdrPreview.pagination.total })}</strong><span>{t('sdrPreview.withoutBlockers', { count: sdrPreview.pageSummary.withoutBlockers })}</span><span>{t('sdrPreview.blocked', { count: sdrPreview.pageSummary.blocked })}</span></div>
        {sdrPreview.leads.length === 0 ? <WorkspaceState kind="empty" message={t('sdrPreview.empty')} /> : <ul className="sdr-preview-list">{sdrPreview.leads.map((lead) => <li key={lead.leadId}><div><strong>{lead.accountName}</strong><small>{lead.contactName ?? t('leadContacts.noPrimary')} · {t(`leads.sources.${lead.source}`)}</small></div>{lead.blockers.length === 0 ? <span className="sdr-preview-ready">{t('sdrPreview.ready')}</span> : <ul>{lead.blockers.map((blocker) => <li key={blocker}>{t(`sdrReadiness.blockers.${blocker}`)}</li>)}</ul>}</li>)}</ul>}
        <div className="sdr-preview-pagination"><Button aria-label={t('table.previous')} disabled={sdrPreview.pagination.offset === PAGINATION_OFFSET_START || bulkApproveLoading} onClick={() => void loadSdrPreview(Math.max(PAGINATION_OFFSET_START, sdrPreview.pagination.offset - sdrPreview.pagination.limit))}><ChevronLeft size={16} aria-hidden="true" /></Button><PaginationPages page={Math.floor(sdrPreview.pagination.offset / sdrPreview.pagination.limit) + 1} pageCount={Math.max(PAGINATION_MINIMUM_PAGE_COUNT, Math.ceil(sdrPreview.pagination.total / sdrPreview.pagination.limit))} onPageChange={(page) => void loadSdrPreview((page - 1) * sdrPreview.pagination.limit)} /><Button aria-label={t('table.next')} disabled={!sdrPreview.pagination.hasNextPage || bulkApproveLoading} onClick={() => void loadSdrPreview(sdrPreview.pagination.offset + sdrPreview.pagination.limit)}><ChevronRight size={16} aria-hidden="true" /></Button></div>
        {sdrPreview.leads.length > 0 && <details className="sdr-bulk-approve">
          <summary>{t('sdrPreview.bulkApprove.title')}</summary>
          <p className="form-hint">{t('sdrPreview.bulkApprove.description', { count: sdrPreview.leads.length })}</p>
          <form onSubmit={(event) => void submitBulkApprove(event)}>
            <label>{t('sdrPreview.bulkApprove.basis')}<SelectField value={bulkApproveBasis} onChange={(event) => setBulkApproveBasis(event.target.value)} required><option value="">{t('contactOutreach.chooseBasis')}</option>{CONTACT_OUTREACH_BASIS_VALUES.map((basis) => <option key={basis} value={basis}>{t(`contactOutreach.bases.${basis}`)}</option>)}</SelectField></label>
            <label>{t('sdrPreview.bulkApprove.evidence')}<TextareaField value={bulkApproveEvidence} onChange={(event) => setBulkApproveEvidence(event.target.value)} maxLength={2000} minLength={3} required /></label>
            {bulkApproveMessage && <p className={bulkApproveMessage.kind === 'error' ? 'form-error' : 'form-success'} role="status">{bulkApproveMessage.text}</p>}
            <Button type="submit" variant="primary" disabled={bulkApproveLoading || !bulkApproveBasis || bulkApproveEvidence.trim().length < 3}>{bulkApproveLoading ? t('sdrPreview.bulkApprove.loading') : t('sdrPreview.bulkApprove.action', { count: sdrPreview.leads.length })}</Button>
          </form>
        </details>}
        <p className="form-hint">{t('sdrPreview.noSend')}</p>
      </>}
    </Modal>
    <Modal open={startConversationLead !== null && !confirmAssignedLeadSend} onOpenChange={(open) => { if (!open && !startConversationLoading) { setStartConversationLead(null); setStartConversationError(''); setConfirmAssignedLeadSend(false) } }} title={t('leads.startConversationTitle')} description={t('leads.startConversationDescription')} closeLabel={t('common.close')} className="lead-start-conversation-modal">
      {startConversationLoading && startConversationChannels.length === 0 ? <div className="lead-start-conversation-form lead-start-conv-sk" aria-hidden="true"><span className="skeleton lead-sk-field-label" /><span className="skeleton lead-sk-field-block" /><span className="skeleton lead-sk-field-label" /><span className="skeleton lead-sk-field-block" /><span className="skeleton lead-sk-textarea" /><span className="skeleton lead-sk-btn-full" /></div> : <form className="lead-start-conversation-form" onSubmit={(event) => void startConversation(event)}>
        {startConversationContacts.length + Number(Boolean(startConversationCompanyPhone)) > 1 ? <label>{t('leads.startConversationRecipient')}<SelectField value={startConversationContactId} onChange={(event) => changeStartConversationContact(event.target.value)} required><option value="">{t('leads.startConversationChooseContact')}</option>{startConversationCompanyPhone && <option value="company-phone">{t('leads.startConversationCompanyPhoneOption', { phone: startConversationCompanyPhone })}</option>}{startConversationContacts.map((contact) => <option key={contact.id} value={contact.id}>{t('leads.startConversationContactOption', { name: contact.name, phone: contact.phone })}{contact.isPrimary ? ` · ${t('leadContacts.primary')}` : ''}{contact.outreachDecision === CONTACT_OUTREACH_DECISION.blocked ? ` · ${t('contactOutreach.decisions.blocked')}` : ''}</option>)}</SelectField></label> : <p className="lead-start-conversation-contact"><strong>{startConversationContactId === 'company-phone' ? startConversationCompanyContactName : startConversationContacts[0]?.name || startConversationLead?.contactName || startConversationLead?.accountName}</strong><span>{startConversationContactId === 'company-phone' ? startConversationCompanyPhone : startConversationContacts[0]?.phone || startConversationLead?.phone}</span></p>}
        {startConversationContactId && <div className="lead-start-conversation-number-check" role="status"><p className={`form-hint${startConversationPhoneCheck?.key === startConversationPhoneCheckKey && startConversationPhoneCheck.status !== 'available' && startConversationPhoneCheck.status !== 'checking' ? ' is-warning' : ''}`}>{startConversationPhoneCheck?.key !== startConversationPhoneCheckKey || startConversationPhoneCheck.status === 'checking' ? t('leads.startConversationNumberChecking') : startConversationPhoneCheck.status === 'available' ? t('leads.startConversationNumberAvailable') : startConversationPhoneCheck.status === 'not-whatsapp' ? t('leads.startConversationNumberNoWhatsapp') : t('leads.startConversationNumberCheckFailed', { recipient: selectedStartConversationPhone || t('leads.startConversationSelectedContact'), sender: startConversationChannels.find((channel) => channel.id === startConversationChannelId)?.phoneNumber ?? t('leads.startConversationSelectedNumber') })}</p>{startConversationPhoneCheck?.key === startConversationPhoneCheckKey && startConversationPhoneCheck.status === 'failed' && <Button type="button" onClick={() => setStartConversationPhoneCheckAttempt((attempt) => attempt + 1)}>{t('leads.startConversationNumberRetry')}</Button>}</div>}
        {startConversationContactId !== 'company-phone' && startConversationContacts.find((contact) => contact.id === startConversationContactId)?.outreachDecision === CONTACT_OUTREACH_DECISION.blocked && <p className="form-error" role="alert">{t('leads.startConversationBlocked')}</p>}
        {startConversationChannels.length === 0 ? <WorkspaceState kind="empty" compact message={startConversationError || t('leads.startConversationNoChannels')} /> : <label>{t('leads.startConversationChannel')}<SelectField value={startConversationChannelId} onChange={(event) => changeStartConversationChannel(event.target.value)} required>{startConversationChannels.map((channel) => <option key={channel.id} value={channel.id}>{channel.displayName} · {channel.phoneNumber}</option>)}</SelectField></label>}
        {startConversationChannels.length > 0 && <label>{t('leads.startConversationMessage')}<TextareaField value={startConversationMessage} onChange={(event) => { setStartConversationMessage(event.target.value); setStartConversationMessageEdited(true) }} required maxLength={4096} rows={3} /></label>}
        {!startConversationHasTemplate && !startConversationMessageEdited && <p className="lead-start-conversation-guidance">{t('leads.startConversationNoTemplate')}</p>}
        {startConversationError && <p className="form-error" role="alert">{startConversationError}</p>}
        <Button type="submit" variant="primary" disabled={!startConversationContactId || startConversationContacts.find((contact) => contact.id === startConversationContactId)?.outreachDecision === CONTACT_OUTREACH_DECISION.blocked || startConversationPhoneCheck?.key !== startConversationPhoneCheckKey || startConversationPhoneCheck.status !== 'available' || !startConversationChannelId || !startConversationMessage.trim() || startConversationLoading}><MessageCirclePlus size={16} />{startConversationLoading ? t('common.loading') : t('leads.startConversationAction')}</Button>
      </form>}
    </Modal>
    <ConfirmDialog open={confirmAssignedLeadSend} onOpenChange={(open) => { setConfirmAssignedLeadSend(open); if (!open) { setStartConversationLead(null); setStartConversationError('') } }} title={t('leads.assignedLeadSendTitle')} description={t('leads.assignedLeadSendConfirm', { name: startConversationLead?.assignedToName ?? t('leads.unknownAssignee') })} confirmLabel={t('leads.sendAnyway')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} onConfirm={async () => await sendStartConversationMessage(false) || false} />
    <Modal open={showForm} onOpenChange={(open) => { setShowForm(open); if (!open) { setError(''); setDuplicateCandidates(null); setDuplicateOverrideReason('') } }} title={t('leads.newLead')} description={t('leads.newLeadHint')} closeLabel={t('common.close')} className="lead-create-modal">
    <form className="lead-form" onSubmit={createLead}>
      {businessLines.length === 0 ? <WorkspaceState kind="empty" compact message={t('businessLines.empty')}><Button type="button" onClick={() => { setShowForm(false); navigate('/settings/business-lines') }}>{t('businessLines.createFirstLine')}</Button></WorkspaceState> : <div className="lead-fields">
        <label>{t('businessLines.title')}<SelectField value={form.businessLineId} onChange={(event) => updateLeadForm({ businessLineId: event.target.value })} required><option value="" disabled>{t('businessLines.selectLine')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
        <label>{t('leads.company')}<TextField value={form.accountName} onChange={(event) => updateLeadForm({ accountName: event.target.value })} minLength={2} maxLength={160} required /></label>
        <label>{t('leads.contactName')}<TextField value={form.contactName ?? ''} onChange={(event) => updateLeadForm({ contactName: event.target.value })} minLength={2} maxLength={160} /></label>
        <label>{t('common.email')}<TextField type="email" normalize="email" value={form.email ?? ''} onChange={(event) => updateLeadForm({ email: event.target.value })} /></label>
        <label>{t('common.phone')}<PhoneField value={form.phone ?? ''} onValueChange={(phone) => updateLeadForm({ phone })} /></label>
      </div>}
      <p className="form-hint">{t('leads.contactChannelHint')}</p>
      {duplicateCandidates && <section className="lead-duplicate-review" aria-live="polite"><div><strong>{t('leadDuplicateReview.title')}</strong><p>{t('leadDuplicateReview.hint')}</p></div><ul>{duplicateCandidates.map((candidate) => <li key={candidate.id}><span><strong>{candidate.accountName}{candidate.contactName ? ` · ${candidate.contactName}` : ''}</strong><small>{t(`leadStatuses.${candidate.status}`)} · {candidate.matchedBy.map((match) => t(`leadDuplicateReview.matchedBy.${match}`)).join(', ')}</small></span></li>)}</ul><label>{t('leadDuplicateReview.overrideReason')}<TextareaField value={duplicateOverrideReason} onChange={(event) => setDuplicateOverrideReason(event.target.value)} minLength={3} maxLength={500} required /></label><div className="lead-duplicate-actions"><Button type="button" className="status-change-cancel" disabled={saving} onClick={() => { setDuplicateCandidates(null); setDuplicateOverrideReason('') }}>{t('common.cancel')}</Button><Button type="button" variant="primary" disabled={saving || duplicateOverrideReason.trim().length < 3} onClick={() => void saveLead(duplicateOverrideReason.trim())}>{saving ? t('common.saving') : t('leadDuplicateReview.createAnyway')}</Button></div></section>}
      {!duplicateCandidates && businessLines.length > 0 && <Button variant="primary" disabled={saving || checkingDuplicates}>{checkingDuplicates ? t('leadDuplicateReview.checking') : saving ? t('common.saving') : t('leads.saveLead')}</Button>}
    </form>
    </Modal>
    <Modal open={contactsLead !== null} onOpenChange={(open) => { if (!open) { contactsRequestId.current += 1; setContactsLead(null); setContactsError(''); setContactsGuidance(''); setAccountContactsError(''); setAccountContacts(null); setQualificationFactsError(''); setQualificationFacts(null); setQualificationFactForm(defaultQualificationFactForm); setContactForm({ name: '', email: '', phone: '', jobTitle: '', isInterested: false, referralNote: '', notes: '' }); setActiveContactsTab(LEAD_CONTACT_MODAL_TAB.contacts); setQualificationSuggestions([]); setQualificationSuggestionsGenerated(false); setQualificationSuggestionsLoading(false); setQualificationSuggestionsError(''); setQualificationConversationMissing(false) } }} title={t('leadContacts.title', { company: contactsLead?.accountName ?? '' })} description={t('leadContacts.description')} closeLabel={t('common.close')} className="lead-contacts-modal">
      {contactsError && <WorkspaceState kind="error" compact message={contactsError} />}
      {contactsGuidance && <p className="lead-contacts-guidance" role="status">{contactsGuidance}</p>}
      {contactsLoading ? <div className="lead-contacts-list lead-contacts-sk" aria-hidden="true">{Array.from({ length: 2 }, (_, i) => <div key={i} className="lead-contact-card"><div className="lead-contact-card-heading"><div><span className="skeleton lead-sk-name" style={{ width: `${[65, 78][i]}%` }} /><span className="skeleton lead-sk-sub" style={{ width: `${[45, 55][i]}%` }} /></div></div><span className="skeleton lead-sk-sub" style={{ width: '55%' }} /></div>)}</div> : <>
        <Tabs className="lead-contacts-tabs" role="tablist" aria-label={t('leadContacts.sections')} onKeyDown={handleTabListKeyDown}>
          <Button id={LEAD_CONTACT_MODAL_TAB_ID.contacts} type="button" role="tab" aria-selected={activeContactsTab === LEAD_CONTACT_MODAL_TAB.contacts} aria-controls={LEAD_CONTACT_MODAL_TAB_ID.contactsPanel} tabIndex={activeContactsTab === LEAD_CONTACT_MODAL_TAB.contacts ? 0 : -1} className={activeContactsTab === LEAD_CONTACT_MODAL_TAB.contacts ? 'is-active' : ''} onClick={() => setActiveContactsTab(LEAD_CONTACT_MODAL_TAB.contacts)}><Users size={16} aria-hidden="true" />{t('leadContacts.contactsTab')}</Button>
          <Button id={LEAD_CONTACT_MODAL_TAB_ID.qualification} type="button" role="tab" aria-selected={activeContactsTab === LEAD_CONTACT_MODAL_TAB.qualification} aria-controls={LEAD_CONTACT_MODAL_TAB_ID.qualificationPanel} tabIndex={activeContactsTab === LEAD_CONTACT_MODAL_TAB.qualification ? 0 : -1} className={activeContactsTab === LEAD_CONTACT_MODAL_TAB.qualification ? 'is-active' : ''} onClick={() => setActiveContactsTab(LEAD_CONTACT_MODAL_TAB.qualification)}><Sparkles size={16} aria-hidden="true" />{t('leadContacts.qualificationTab')}</Button>
        </Tabs>
        <div hidden={activeContactsTab !== LEAD_CONTACT_MODAL_TAB.contacts} className="lead-contacts-tab-panel" role="tabpanel" id={LEAD_CONTACT_MODAL_TAB_ID.contactsPanel} aria-labelledby={LEAD_CONTACT_MODAL_TAB_ID.contacts} tabIndex={0}>
        <section className="lead-account-contacts" aria-labelledby="lead-account-contacts-title">
          <header><div><h3 id="lead-account-contacts-title">{t('leadContacts.accountContactsTitle')}</h3><p>{t('leadContacts.accountContactsDescription')}</p></div></header>
          {accountContactsError && <><WorkspaceState kind="error" compact message={accountContactsError} /><Button type="button" onClick={() => contactsLead && void loadAccountContacts(contactsLead.id, accountContactsOffset)}>{t('leadContacts.retryAccountContacts')}</Button></>}
          {accountContactsLoading ? <ul className="lead-account-contact-list" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <li key={i} className="lead-account-sk-item"><div><span className="skeleton lead-sk-name" style={{ width: `${[65, 78, 60][i]}%` }} /><span className="skeleton lead-sk-sub" style={{ width: `${[80, 68, 75][i]}%` }} /></div><span className="skeleton lead-sk-btn" /></li>)}</ul> : accountContacts && !accountContactsError && (accountContacts.data.length ? <ul className="lead-account-contact-list">
            {accountContacts.data.map((person) => <li key={person.id}><div><strong>{person.name}</strong><span>{person.email ?? person.phone ?? t('leadContacts.noChannel')}</span></div><Button type="button" disabled={linkingAccountContactId !== EMPTY_IDENTIFIER} onClick={() => void linkAccountContact(person.id)}>{linkingAccountContactId === person.id ? t('common.saving') : t('leadContacts.linkToLead')}</Button></li>)}
          </ul> : <WorkspaceState kind="empty" message={t('leadContacts.noAccountContactsToLink')} />)}
          {accountContacts && accountContacts.pagination.total > LEAD_ACCOUNT_CONTACT_LIMITS.pageSize && <div className="lead-account-contact-pagination">
            <Button type="button" disabled={accountContactsOffset <= LEAD_ACCOUNT_CONTACT_LIMITS.offsetStart || accountContactsLoading} onClick={() => contactsLead && void loadAccountContacts(contactsLead.id, Math.max(LEAD_ACCOUNT_CONTACT_LIMITS.offsetStart, accountContactsOffset - LEAD_ACCOUNT_CONTACT_LIMITS.pageSize))}>{t('common.previousPage')}</Button>
            <PaginationPages page={Math.floor(accountContactsOffset / LEAD_ACCOUNT_CONTACT_LIMITS.pageSize) + 1} pageCount={Math.max(1, Math.ceil(accountContacts.pagination.total / LEAD_ACCOUNT_CONTACT_LIMITS.pageSize))} onPageChange={(page) => contactsLead && void loadAccountContacts(contactsLead.id, (page - 1) * LEAD_ACCOUNT_CONTACT_LIMITS.pageSize)} disabled={accountContactsLoading} />
            <Button type="button" disabled={!accountContacts.pagination.hasNextPage || accountContactsLoading} onClick={() => contactsLead && void loadAccountContacts(contactsLead.id, accountContactsOffset + LEAD_ACCOUNT_CONTACT_LIMITS.pageSize)}>{t('common.nextPage')}</Button>
          </div>}
        </section>
        <section className="lead-contacts-list" aria-label={t('leadContacts.listLabel')}>
          {leadContacts.length === 0 ? <WorkspaceState kind="empty" message={t('leadContacts.empty')} /> : leadContacts.map((contact) => <article className="lead-contact-card" key={contact.id}>
            <div className="lead-contact-card-heading"><div><strong>{contact.name}</strong>{contact.jobTitle && <span>{contact.jobTitle}</span>}</div>{contact.isPrimary && <span className="lead-contact-primary"><Star size={14} fill="currentColor" />{t('leadContacts.primary')}</span>}</div>
            <div className="lead-contact-card-details">{contact.email && <span>{contact.email}</span>}{contact.phone && <span>{contact.phone}</span>}{!contact.email && !contact.phone && <span>{t('leadContacts.noChannel')}</span>}</div>
            {contact.referralNote && <p><strong>{t('leadContacts.referral')}:</strong> {contact.referralNote}</p>}
            {contact.notes && <p>{contact.notes}</p>}
            <div className="lead-contact-card-actions">
              <label><CheckboxField checked={contact.isInterested} onChange={(event) => void updateContactInterest(contact, event.target.checked)} />{t('leadContacts.interested')}</label>
              {contact.hasConversation && <span className="lead-contact-conversation">{t('leadContacts.inConversation')}</span>}
              {!contact.isPrimary && <Button type="button" onClick={() => void makePrimaryContact(contact)}>{t('leadContacts.makePrimary')}</Button>}
            </div>
            {(() => {
              const draft = outreachDrafts[contact.id] ?? { decision: contact.outreachDecision, basis: contact.outreachBasis ?? '', evidence: contact.outreachEvidence ?? '' }
              const requiresEvidence = draft.decision !== CONTACT_OUTREACH_DECISION.pending
              return <div className="lead-outreach-review"><strong>{t('contactOutreach.title')}</strong><div className="lead-outreach-review-fields">
                <label>{t('contactOutreach.decision')}<SelectField value={draft.decision} onChange={(event) => { const decision = CONTACT_OUTREACH_DECISION_VALUES.find((value) => value === event.target.value); if (decision) updateOutreachDraft(contact, { decision, basis: decision === CONTACT_OUTREACH_DECISION.pending ? '' : draft.basis, evidence: decision === CONTACT_OUTREACH_DECISION.pending ? '' : draft.evidence }) }}><option value={CONTACT_OUTREACH_DECISION.pending}>{t('contactOutreach.decisions.pending')}</option><option value={CONTACT_OUTREACH_DECISION.approved}>{t('contactOutreach.decisions.approved')}</option><option value={CONTACT_OUTREACH_DECISION.blocked}>{t('contactOutreach.decisions.blocked')}</option></SelectField></label>
                {requiresEvidence && <><label>{t('contactOutreach.basis')}<SelectField value={draft.basis} onChange={(event) => { const basis = CONTACT_OUTREACH_BASIS_VALUES.find((value) => value === event.target.value); if (basis) updateOutreachDraft(contact, { basis }) }}><option value="">{t('contactOutreach.chooseBasis')}</option>{CONTACT_OUTREACH_BASIS_VALUES.map((basis) => <option key={basis} value={basis}>{t(`contactOutreach.bases.${basis}`)}</option>)}</SelectField></label><label>{t('contactOutreach.evidence')}<TextareaField value={draft.evidence} onChange={(event) => updateOutreachDraft(contact, { evidence: event.target.value })} maxLength={2000} minLength={3} required /></label></>}
              </div><div className="lead-outreach-review-footer">{contact.outreachReviewedAt && <small>{t('contactOutreach.reviewedBy', { name: contact.outreachReviewedByName ?? t('leadAssignment.unknownAssignee'), date: formatOperationDateTime(contact.outreachReviewedAt, i18n.language) })}</small>}<Button type="button" disabled={outreachSavingContactId === contact.id || (requiresEvidence && (!draft.basis || draft.evidence.trim().length < 3))} onClick={() => void saveContactOutreachReview(contact)}>{outreachSavingContactId === contact.id ? t('common.saving') : t('contactOutreach.save')}</Button></div></div>
            })()}
          </article>)}
        </section>
        <form className="lead-contact-form" onSubmit={saveContact}>
          <h3>{t('leadContacts.add')}</h3>
          <div className="lead-contact-fields">
            <label>{t('leadContacts.name')}<TextField value={contactForm.name} onChange={(event) => setContactForm((current) => ({ ...current, name: event.target.value }))} minLength={2} maxLength={160} required /></label>
            <label>{t('leadContacts.jobTitle')}<TextField value={contactForm.jobTitle ?? ''} onChange={(event) => setContactForm((current) => ({ ...current, jobTitle: event.target.value }))} maxLength={120} placeholder={t('leadContacts.jobTitleHint')} /></label>
            <label>{t('common.email')}<TextField type="email" normalize="email" value={contactForm.email ?? ''} onChange={(event) => setContactForm((current) => ({ ...current, email: event.target.value }))} maxLength={254} /></label>
            <label>{t('common.phone')}<PhoneField value={contactForm.phone ?? ''} onValueChange={(phone) => setContactForm((current) => ({ ...current, phone }))} /></label>
            <label>{t('leadContacts.referral')}<TextField value={contactForm.referralNote ?? ''} onChange={(event) => setContactForm((current) => ({ ...current, referralNote: event.target.value }))} maxLength={500} placeholder={t('leadContacts.referralHint')} /></label>
            <label>{t('leadContacts.notes')}<TextareaField value={contactForm.notes ?? ''} onChange={(event) => setContactForm((current) => ({ ...current, notes: event.target.value }))} maxLength={2000} /></label>
          </div>
          <p className="lead-contact-form-hint">{t('leadContacts.optionalChannelHint')}</p>
          <label className="lead-contact-interest-field"><CheckboxField checked={contactForm.isInterested} onChange={(event) => setContactForm((current) => ({ ...current, isInterested: event.target.checked }))} />{t('leadContacts.markInterested')}</label>
          <Button variant="primary" disabled={contactsSaving}>{contactsSaving ? t('common.saving') : t('leadContacts.save')}</Button>
        </form>
        </div>
        <div hidden={activeContactsTab !== LEAD_CONTACT_MODAL_TAB.qualification} className="lead-contacts-tab-panel" role="tabpanel" id={LEAD_CONTACT_MODAL_TAB_ID.qualificationPanel} aria-labelledby={LEAD_CONTACT_MODAL_TAB_ID.qualification} tabIndex={0}>
        <section className="lead-qualification-facts" aria-labelledby="lead-qualification-title">
          <header><div><h3 id="lead-qualification-title">{t('leadQualification.title')}</h3><p>{t('leadQualification.description')}</p></div><div className="lead-qualification-heading-actions">{qualificationFacts && <span>{t('leadQualification.factCount', { count: qualificationFacts.pagination.total })}</span>}<Button type="button" disabled={qualificationSuggestionsLoading || qualificationConversationMissing} onClick={() => void generateQualificationSuggestions()}>{qualificationSuggestionsLoading ? <Loader2 size={16} className="lead-qual-spin" aria-hidden="true" /> : <Sparkles size={16} />}{qualificationSuggestionsLoading ? t('leadQualification.suggesting') : t('leadQualification.suggest')}</Button></div></header>
          <p className="lead-qualification-suggestion-hint">{t('leadQualification.suggestionReviewHint')}</p>
          {qualificationConversationMissing && <WorkspaceState kind="empty" compact message={t('leadQualification.noConversation')} />}
          {qualificationSuggestionsError && <WorkspaceState kind="error" compact message={qualificationSuggestionsError} />}
          {qualificationSuggestionsLoading && <ul className="lead-qualification-suggestion-list lead-sug-sk-list" aria-hidden="true">{Array.from({ length: 2 }, (_, i) => <li key={i}><div className="lead-qualification-fact-heading"><span className="skeleton lead-sk-name" style={{ width: `${[65, 80][i]}%` }} /><span className="skeleton lead-sk-badge-sm" /></div><span className="skeleton lead-sk-sub" style={{ width: `${[85, 70][i]}%` }} /><span className="skeleton lead-sug-sk-block" style={{ width: `${[90, 80][i]}%` }} /></li>)}</ul>}
          {qualificationSuggestionsGenerated && !qualificationSuggestionsLoading && !qualificationSuggestionsError && (qualificationSuggestions.length ? <section className="lead-qualification-suggestion-list" aria-label={t('leadQualification.suggestionsTitle')}><h4>{t('leadQualification.suggestionsTitle')}</h4><ul>{qualificationSuggestions.map((suggestion) => {
            const key = qualificationSuggestionKey(suggestion)
            return <li key={key}><div className="lead-qualification-fact-heading"><strong>{t(`leadQualification.keys.${suggestion.factKey}`, { defaultValue: suggestion.factKey })}</strong><span>{t(`leadQualification.states.${suggestion.state}`)}</span></div>{suggestion.value !== null && <p>{suggestion.value}</p>}<blockquote>{suggestion.evidence}</blockquote><small>{t('leadQualification.sourceMessageAt', { date: formatOperationDateTime(suggestion.sourceMessageAt, i18n.language) })}</small><div className="lead-qualification-suggestion-actions"><Button type="button" disabled={Boolean(savingQualificationSuggestionKey)} onClick={() => void acceptQualificationSuggestion(suggestion)}><Check size={15} />{savingQualificationSuggestionKey === key ? t('common.saving') : t('leadQualification.acceptSuggestion')}</Button><Button type="button" disabled={Boolean(savingQualificationSuggestionKey)} onClick={() => setQualificationSuggestions((current) => current.filter((item) => qualificationSuggestionKey(item) !== key))}><X size={15} />{t('leadQualification.dismissSuggestion')}</Button></div></li>
          })}</ul></section> : <WorkspaceState kind="empty" compact message={t('leadQualification.noSuggestions')} />)}
          {qualificationFactsError && <><WorkspaceState kind="error" compact message={qualificationFactsError} /><Button type="button" onClick={() => contactsLead && void loadQualificationFacts(contactsLead.id, qualificationFactsOffset)}>{t('leadQualification.retry')}</Button></>}
          {qualificationFactsLoading ? <ol className="lead-qualification-fact-list" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <li key={i} className="lead-qual-sk-item"><div className="lead-qualification-fact-heading"><span className="skeleton lead-sk-name" style={{ width: `${[55, 70, 60][i]}%` }} /><span className="skeleton lead-sk-badge-sm" /></div><span className="skeleton lead-sk-sub" style={{ width: `${[85, 75, 90][i]}%` }} /></li>)}</ol> : qualificationFacts && !qualificationFactsError && (qualificationFacts.data.length ? <ol className="lead-qualification-fact-list">
            {qualificationFacts.data.map((fact: QualificationFactDto) => <li key={fact.id}>
              <div className="lead-qualification-fact-heading"><strong>{t(`leadQualification.keys.${fact.factKey}`, { defaultValue: fact.factKey })}</strong><span>{t(`leadQualification.states.${fact.state}`)}</span></div>
              {fact.value !== null && <p>{fact.value}</p>}
              {fact.evidence && <small>{t('leadQualification.evidence')}: {fact.evidence}</small>}
              <small>{t(`leadQualification.sources.${fact.source}`)} · {formatOperationDateTime(fact.recordedAt, i18n.language)}</small>
            </li>)}
          </ol> : <WorkspaceState kind="empty" message={t('leadQualification.empty')} />)}
          {qualificationFacts && qualificationFacts.pagination.total > LEAD_QUALIFICATION_FACT_LIMITS.pageSize && <div className="lead-qualification-pagination">
            <Button type="button" disabled={qualificationFactsOffset <= LEAD_QUALIFICATION_FACT_LIMITS.offsetStart || qualificationFactsLoading} onClick={() => contactsLead && void loadQualificationFacts(contactsLead.id, Math.max(LEAD_QUALIFICATION_FACT_LIMITS.offsetStart, qualificationFactsOffset - LEAD_QUALIFICATION_FACT_LIMITS.pageSize))}>{t('common.previousPage')}</Button>
            <PaginationPages page={Math.floor(qualificationFactsOffset / LEAD_QUALIFICATION_FACT_LIMITS.pageSize) + 1} pageCount={Math.max(1, Math.ceil(qualificationFacts.pagination.total / LEAD_QUALIFICATION_FACT_LIMITS.pageSize))} onPageChange={(page) => contactsLead && void loadQualificationFacts(contactsLead.id, (page - 1) * LEAD_QUALIFICATION_FACT_LIMITS.pageSize)} disabled={qualificationFactsLoading} />
            <Button type="button" disabled={!qualificationFacts.pagination.hasNextPage || qualificationFactsLoading} onClick={() => contactsLead && void loadQualificationFacts(contactsLead.id, qualificationFactsOffset + LEAD_QUALIFICATION_FACT_LIMITS.pageSize)}>{t('common.nextPage')}</Button>
          </div>}
          <form className="lead-qualification-form" onSubmit={saveQualificationFact}>
            <h4>{t('leadQualification.add')}</h4>
            <div className="lead-qualification-fields">
              <label>{t('leadQualification.fact')}<SelectField value={qualificationFactForm.factKey} onChange={(event) => { const factKey = LEAD_QUALIFICATION_FACT_KEYS.find((key) => key === event.target.value); if (factKey) setQualificationFactForm((current) => ({ ...current, factKey })) }}>{LEAD_QUALIFICATION_FACT_KEYS.map((key) => <option key={key} value={key}>{t(`leadQualification.keys.${key}`)}</option>)}</SelectField></label>
              <label>{t('leadQualification.state')}<SelectField value={qualificationFactForm.state} onChange={(event) => { const state = LEAD_QUALIFICATION_FACT_STATES.find((item) => item === event.target.value); if (state) setQualificationFactForm((current) => ({ ...current, state, value: state === LEAD_QUALIFICATION_FACT_STATE.unknown || state === LEAD_QUALIFICATION_FACT_STATE.notApplicable ? null : current.value ?? '' })) }}>{LEAD_QUALIFICATION_FACT_STATES.map((state) => <option key={state} value={state}>{t(`leadQualification.states.${state}`)}</option>)}</SelectField></label>
              {qualificationFactForm.state !== LEAD_QUALIFICATION_FACT_STATE.unknown && qualificationFactForm.state !== LEAD_QUALIFICATION_FACT_STATE.notApplicable && <label>{t('leadQualification.value')}<TextField value={qualificationFactForm.value ?? ''} onChange={(event) => setQualificationFactForm((current) => ({ ...current, value: event.target.value }))} maxLength={LEAD_QUALIFICATION_FACT_LIMITS.valueMaxLength} required /></label>}
              {qualificationFactForm.state !== LEAD_QUALIFICATION_FACT_STATE.unknown && qualificationFactForm.state !== LEAD_QUALIFICATION_FACT_STATE.notApplicable && <label>{t('leadQualification.evidence')}<TextareaField value={qualificationFactForm.evidence ?? ''} onChange={(event) => setQualificationFactForm((current) => ({ ...current, evidence: event.target.value }))} minLength={LEAD_QUALIFICATION_FACT_LIMITS.evidenceMinLength} maxLength={LEAD_QUALIFICATION_FACT_LIMITS.valueMaxLength} required /></label>}
            </div>
            <Button variant="primary" disabled={qualificationFactsSaving}>{qualificationFactsSaving ? t('common.saving') : t('leadQualification.save')}</Button>
          </form>
        </section>
        </div>
      </>}
    </Modal>
    <Modal open={readinessLead !== null} onOpenChange={(open) => { if (!open) { setReadinessLead(null); setReadiness(null); setReadinessError(false) } }} title={t('sdrReadiness.title', { company: readinessLead?.accountName ?? '' })} description={t('sdrReadiness.description')} closeLabel={t('common.close')}>
      {readinessLoading ? <div className="sdr-readiness-content" aria-hidden="true"><span className="skeleton sdr-readiness-sk-summary" /><div className="sdr-readiness-group"><span className="skeleton sdr-sk-heading" /><ul className="sdr-readiness-list">{Array.from({ length: 3 }, (_, i) => <li key={i} className="lead-readiness-sk-item"><span className="skeleton lead-sk-sub" style={{ width: `${[72, 85, 65][i]}%` }} /></li>)}</ul></div></div> : readinessError ? <WorkspaceState kind="error" compact message={t('sdrReadiness.loadFailed')} /> : readiness && <div className="sdr-readiness-content">
        <div className={`sdr-readiness-summary${readiness.blockers.length ? ' has-blockers' : ' is-ready'}`}><strong>{readiness.blockers.length ? t('sdrReadiness.summary', { count: readiness.blockers.length }) : t('sdrReadiness.readySummary')}</strong></div>
        {readiness.blockers.length === 0 ? <WorkspaceState kind="empty" compact message={t('sdrReadiness.allClear')} /> : <>
          {readiness.blockers.some((blocker) => readinessActionForBlocker(blocker)) && <section className="sdr-readiness-group"><h3>{t('sdrReadiness.actionRequired')}</h3><ul className="sdr-readiness-list">{readiness.blockers.filter((blocker) => readinessActionForBlocker(blocker)).map((blocker) => {
            const action = readinessActionForBlocker(blocker)
            if (!action) return null
            return <li key={blocker}><div><strong>{t(`sdrReadiness.blockers.${blocker}`)}</strong><Button type="button" className="text-button" onClick={() => runReadinessAction(action)}>{t(`sdrReadiness.actions.${action}`)}</Button></div></li>
          })}</ul></section>}
          {readiness.blockers.some((blocker) => !readinessActionForBlocker(blocker)) && <section className="sdr-readiness-group"><h3>{t('sdrReadiness.reviewConditions')}</h3><ul className="sdr-readiness-list">{readiness.blockers.filter((blocker) => !readinessActionForBlocker(blocker)).map((blocker) => <li key={blocker}><strong>{t(`sdrReadiness.blockers.${blocker}`)}</strong></li>)}</ul></section>}
        </>}
        <p className="form-hint">{t('sdrReadiness.noSend')}</p>
      </div>}
    </Modal>
    <Modal open={enrollLead !== null} onOpenChange={(open) => { if (!open && !enrollSaving) { setEnrollLead(null); setEnrollError('') } }} title={t('followUpSequences.enrollTitle')} description={t('followUpSequences.enrollDescription')} closeLabel={t('common.close')} className="lead-enroll-modal">
      {enrollLoading ? <WorkspaceState kind="loading" compact message={t('followUpSequences.enrollLoading')} /> : <form onSubmit={(event) => void submitEnrollment(event)}>
        {enrollSequences.filter((s) => s.isActive).length === 0 && !enrollLoading ? <><WorkspaceState kind="empty" compact message={t('followUpSequences.enrollEmpty')} /><Button type="button" variant="primary" onClick={() => { setEnrollLead(null); navigate('/settings/follow-up-sequences') }}>{t('followUpSequences.create')}</Button></> : <label>{t('followUpSequences.enrollSequenceLabel')}<SelectField value={enrollSequenceId} onChange={(event) => setEnrollSequenceId(event.target.value)} required><option value="">{t('followUpSequences.enrollChooseSequence')}</option>{enrollSequences.filter((s) => s.isActive).map((seq) => <option key={seq.id} value={seq.id}>{seq.name}</option>)}</SelectField></label>}
        {enrollError && <p className="form-error" role="alert">{enrollError}</p>}
        {enrollSequences.length > 0 && <Button type="submit" variant="primary" disabled={!enrollSequenceId || enrollSaving} aria-busy={enrollSaving}>{enrollSaving ? t('common.saving') : t('followUpSequences.enrollConfirm')}</Button>}
      </form>}
    </Modal>
    {error && leads.length > 0 && <WorkspaceState kind="error" compact message={error} detail={t('table.resultsRetained')} />}
    <div className="lead-list-panel">
      <div className="lead-list-toolbar"><div><h3>{t('leads.queue')}</h3><p>{t('leads.count', { count: total })}</p></div></div>
      <DataTable rows={leads} columns={columns} getRowId={(lead) => lead.id} sort={{ key: sortBy, direction: sortDirection }} onSortChange={(key, direction) => { setSortBy(key); setSortDirection(direction); setOffset(0) }} pagination={{ limit: pageSize, offset, total, hasNextPage }} onPageChange={setOffset} onPageSizeChange={(value) => { setPageSize(value); setOffset(0) }} filters={filters} loading={loading} emptyState={emptyState} emptyStateKind={error ? 'error' : 'empty'} />
    </div>
    <ConfirmDialog open={leadToDelete !== null} onOpenChange={(open) => { if (!open) setLeadToDelete(null) }} title={t('leads.deleteTitle')} description={t('leads.deleteConfirm', { company: leadToDelete?.accountName ?? '' })} confirmLabel={t('leads.deleteConfirmAction')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={async () => {
      if (!leadToDelete || !isPlatformAdmin) return false
      setError('')
      try {
        await api.leads.delete(leadToDelete.id)
        setLeadToDelete(null)
        setRefreshVersion((version) => version + 1)
        return true
      } catch {
        setError(t('leads.deleteFailed'))
        return false
      }
    }} />
  </section>
}
