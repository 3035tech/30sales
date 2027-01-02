import { request, requestBlob } from '../request';
import { apiEventSource } from '../client';
import { z } from 'zod';
import { type ConversationDto, type InboxReplySnippetDto, channelSchema, conversationPageSchema, conversationGroupParticipantsSchema, conversationTagSchema, inboxReplySnippetSchema, inboxReplySnippetsResultSchema, linkPreviewSchema, messageSchema } from '../contracts';
import { buildQueryString } from '../buildQueryString';


export const inboxApi = {
    subscribe: async () => apiEventSource('/api/v1/conversations/events'),
    unreadCount: () => request('/api/v1/conversations/unread-count', z.object({ count: z.number().int().nonnegative() })),
    conversations: (params: { conversationId?: string; businessLineId?: string; status?: ConversationDto['status']; channelId?: string; tagId?: string; ownerUserId?: string; mineOnly?: boolean; search?: string; unreadOnly?: boolean; awaitingHumanReplyOnly?: boolean; archivedOnly?: boolean; sort?: 'priority' | 'newest' | 'oldest'; limit?: number; offset?: number } = {}) => request(`/api/v1/conversations${buildQueryString(params)}`, conversationPageSchema),
    startFromLead: (leadId: string, channelId: string) => request('/api/v1/conversations/start-from-lead', z.object({ conversationId: z.string().uuid(), existing: z.boolean() }), { method: 'POST', body: JSON.stringify({ leadId, channelId }) }),
    sendLeadFirstMessage: (input: { leadId: string; leadContactId: string; channelId: string; bodyText: string; idempotencyKey: string }) => request('/api/v1/conversations/send-lead-first-message', z.object({ conversationId: z.string().uuid(), existing: z.boolean(), message: messageSchema }), { method: 'POST', body: JSON.stringify(input) }),
    channels: () => request('/api/v1/conversations/channels', z.array(channelSchema)),
    tags: () => request('/api/v1/conversations/tags', z.array(conversationTagSchema)),
    replySnippets: (businessLineId: string) => request(`/api/v1/conversations/reply-snippets?businessLineId=${encodeURIComponent(businessLineId)}`, inboxReplySnippetsResultSchema),
    createReplySnippet: (input: { businessLineId: string; title: string; category: InboxReplySnippetDto['category']; bodyText: string }) => request('/api/v1/conversations/reply-snippets', inboxReplySnippetSchema, { method: 'POST', body: JSON.stringify(input) }),
    updateReplySnippet: (snippetId: string, input: { title: string; category: InboxReplySnippetDto['category']; bodyText: string }) => request(`/api/v1/conversations/reply-snippets/${encodeURIComponent(snippetId)}`, inboxReplySnippetSchema, { method: 'PATCH', body: JSON.stringify(input) }),
    deleteReplySnippet: (snippetId: string) => request(`/api/v1/conversations/reply-snippets/${encodeURIComponent(snippetId)}`, z.object({ deleted: z.boolean() }), { method: 'DELETE' }),
    assignees: () => request('/api/v1/conversations/assignees', z.array(z.object({ id: z.string().uuid(), name: z.string(), role: z.string() }))),
    followUpAssignees: (conversationId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/follow-up-assignees`, z.array(z.object({ id: z.string().uuid(), name: z.string(), role: z.string() }))),
    messages: (conversationId: string, params: { limit?: number; offset?: number; search?: string } = {}) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages${buildQueryString(params)}`, z.array(messageSchema)),
    groupParticipants: (conversationId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/group-participants`, conversationGroupParticipantsSchema),
    profilePicture: (conversationId: string) => requestBlob(`/api/v1/conversations/${encodeURIComponent(conversationId)}/avatar`),
    downloadAttachment: (attachmentId: string) => requestBlob(`/api/v1/attachments/${encodeURIComponent(attachmentId)}/content`),
    retryAttachment: (attachmentId: string) => request(`/api/v1/attachments/${encodeURIComponent(attachmentId)}/retry`, z.object({ id: z.string().uuid(), status: z.literal('pending') }), { method: 'POST' }),
    retryMessage: (conversationId: string, messageId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/retry`, messageSchema, { method: 'POST' }),
    markRead: (conversationId: string, lastInboundMessageId: string | null) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/read`, z.object({ conversationId: z.string().uuid(), lastReadAt: z.string().nullable() }), { method: 'POST', body: JSON.stringify({ lastInboundMessageId }) }),
    claim: (conversationId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/claim`, z.object({ id: z.string().uuid(), ownerUserId: z.string().uuid().nullable(), automationMode: z.enum(['assistant','human','paused']) }), { method: 'POST' }),
    assign: (conversationId: string, ownerUserId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/owner`, z.object({ id: z.string().uuid(), ownerUserId: z.string().uuid().nullable(), automationMode: z.enum(['assistant','human','paused']) }), { method: 'PATCH', body: JSON.stringify({ ownerUserId }) }),
    release: (conversationId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/release`, z.object({ id: z.string().uuid(), ownerUserId: z.string().uuid().nullable(), automationMode: z.enum(['assistant','human','paused']) }), { method: 'POST' }),
    setWhatsappContactBlocked: (conversationId: string, blocked: boolean) => request('/api/v1/conversations/' + encodeURIComponent(conversationId) + '/whatsapp-block', z.object({ conversationId: z.string().uuid(), blocked: z.boolean() }), { method: 'POST', body: JSON.stringify({ blocked }) }),
    setArchived: (conversationId: string, archived: boolean) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/archive`, z.object({ conversationId: z.string().uuid(), archived: z.boolean() }), { method: 'PATCH', body: JSON.stringify({ archived }) }),
    setPinned: (conversationId: string, pinned: boolean) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/pin`, z.object({ conversationId: z.string().uuid(), pinned: z.boolean() }), { method: 'PATCH', body: JSON.stringify({ pinned }) }),
    setMuted: (conversationId: string, muted: boolean) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/mute`, z.object({ conversationId: z.string().uuid(), muted: z.boolean() }), { method: 'PATCH', body: JSON.stringify({ muted }) }),
    setStatus: (conversationId: string, status: 'open' | 'resolved') => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/status`, z.object({ id: z.string().uuid(), status: z.enum(['open','resolved']) }), { method: 'PATCH', body: JSON.stringify({ status }) }),
    restoreReplyAssessment: (conversationId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/reply-assessment/restore-waiting`, z.object({ id: z.string().uuid(), outcome: z.literal('needs_reply') }), { method: 'POST' }),
    reconcileContact: (conversationId: string, input: { leadId: string; name?: string; phone?: string; isPrimary: boolean; isInterested: boolean }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/contact`, z.object({ conversationId: z.string().uuid(), leadId: z.string().uuid(), accountName: z.string(), contactName: z.string(), phone: z.string().nullable() }), { method: 'PATCH', body: JSON.stringify(input) }),
    updateContactDetails: (conversationId: string, input: { name: string; email: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/contact-details`, z.object({ conversationId: z.string().uuid(), name: z.string(), email: z.string().nullable() }), { method: 'PATCH', body: JSON.stringify(input) }),
    createOpportunity: (conversationId: string, input: { requestKey: string; leadId?: string; companyName?: string; createOpportunity: boolean; pipelineStageKey?: string; summary: string; confirmedFacts: string[]; unknowns: string[]; nextAction: string; nextActionAt: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/opportunity`, z.object({ opportunityId: z.string().uuid().nullable(), taskId: z.string().uuid(), leadId: z.string().uuid(), leadCreated: z.boolean(), created: z.boolean() }), { method: 'POST', body: JSON.stringify(input) }),
    sendMessage: (conversationId: string, input: { bodyText: string; idempotencyKey: string; targetMessageId?: string; mode?: 'reply' | 'reaction' }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`, messageSchema, { method: 'POST', body: JSON.stringify(input) }),
    setTypingPresence: (conversationId: string, state: 'composing' | 'paused') => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/presence`, z.object({ supported: z.boolean() }), { method: 'POST', body: JSON.stringify({ state }) }),
    editMessage: (conversationId: string, messageId: string, input: { bodyText: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`, z.object({ edited: z.boolean() }), { method: 'PATCH', body: JSON.stringify(input) }),
    deleteMessageForEveryone: (conversationId: string, messageId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/delete-for-everyone`, z.object({ deleted: z.boolean() }), { method: 'DELETE' }),
    hideMessage: (conversationId: string, messageId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`, z.object({ hidden: z.boolean() }), { method: 'DELETE' }),
    sendMediaMessage: (conversationId: string, input: { bodyText: string; idempotencyKey: string; file: File }) => {
      const form = new FormData();
      form.set('file', input.file, input.file.name);
      form.set('bodyText', input.bodyText);
      form.set('idempotencyKey', input.idempotencyKey);
      return request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/media`, messageSchema, { method: 'POST', body: form });
    },
    sendContactMessage: (conversationId: string, input: { fullName: string; phoneNumber: string; organization?: string; email?: string; url?: string; idempotencyKey: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/contact`, messageSchema, { method: 'POST', body: JSON.stringify(input) }),
    sendLocationMessage: (conversationId: string, input: { latitude: number; longitude: number; name?: string; address?: string; idempotencyKey: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/location`, messageSchema, { method: 'POST', body: JSON.stringify(input) }),
    sendStickerMessage: (conversationId: string, file: File) => {
      const form = new FormData();
      form.set('file', file, file.name);
      return request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/sticker`, messageSchema, { method: 'POST', body: form });
    },
    sendPollMessage: (conversationId: string, input: { title: string; options: string[]; selectableCount?: number; idempotencyKey: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/poll`, messageSchema, { method: 'POST', body: JSON.stringify({ ...input, selectableCount: input.selectableCount ?? 1 }) }),
    sendInteractiveMessage: (conversationId: string, input: { kind: 'buttons'; bodyText: string; footer?: string; buttons: string[]; idempotencyKey: string } | { kind: 'list'; bodyText: string; buttonText: string; footer?: string; sections: { title?: string; rows: { title: string; description?: string }[] }[]; idempotencyKey: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/interactive`, messageSchema, { method: 'POST', body: JSON.stringify(input) }),
    createFollowUp: (conversationId: string, input: { requestKey: string; title: string; dueAt: string; assignedToUserId?: string; conversationSummary?: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/follow-up`, z.object({ taskId: z.string().uuid(), leadId: z.string().uuid(), created: z.boolean() }), { method: 'POST', body: JSON.stringify(input) }),
    addNote: (conversationId: string, input: { bodyText: string; idempotencyKey: string }) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/notes`, messageSchema, { method: 'POST', body: JSON.stringify(input) }),
    addTag: (conversationId: string, name: string, color: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/tags`, conversationTagSchema, { method: 'POST', body: JSON.stringify({ name, color }) }),
    removeTag: (conversationId: string, tagId: string) => request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/tags/${encodeURIComponent(tagId)}`, z.object({ success: z.boolean() }), { method: 'DELETE' }),
    linkPreview: (url: string) => request(`/api/v1/conversations/link-preview?url=${encodeURIComponent(url)}`, linkPreviewSchema.nullable()),
  };
