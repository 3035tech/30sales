import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  api,
  ApiError,
  INBOX_REPLY_SNIPPET_ERROR_CODE,
  type InboxReplySnippetDto,
} from '../../lib/api'

export type UseReplySnippetsReturn = {
  replySnippets: InboxReplySnippetDto[]
  setReplySnippets: React.Dispatch<React.SetStateAction<InboxReplySnippetDto[]>>
  replySnippetsCanManage: boolean
  replySnippetsLoading: boolean
  replySnippetsFailed: boolean
  replySnippetsRetry: number
  setReplySnippetsRetry: React.Dispatch<React.SetStateAction<number>>
  replySnippetManagerOpen: boolean
  setReplySnippetManagerOpen: React.Dispatch<React.SetStateAction<boolean>>
  replySnippetFormOpen: boolean
  setReplySnippetFormOpen: React.Dispatch<React.SetStateAction<boolean>>
  replySnippetEditing: InboxReplySnippetDto | null
  setReplySnippetEditing: React.Dispatch<React.SetStateAction<InboxReplySnippetDto | null>>
  replySnippetDeleteTarget: InboxReplySnippetDto | null
  setReplySnippetDeleteTarget: React.Dispatch<React.SetStateAction<InboxReplySnippetDto | null>>
  replySnippetSaving: boolean
  replySnippetError: string
  setReplySnippetError: React.Dispatch<React.SetStateAction<string>>
  replySnippetForm: { title: string; category: InboxReplySnippetDto['category']; bodyText: string }
  setReplySnippetForm: React.Dispatch<React.SetStateAction<{ title: string; category: InboxReplySnippetDto['category']; bodyText: string }>>
  quickRepliesOpen: boolean
  setQuickRepliesOpen: React.Dispatch<React.SetStateAction<boolean>>
  quickRepliesContainerRef: React.RefObject<HTMLDivElement | null>
  quickRepliesKeyboardOpenRef: React.MutableRefObject<boolean>
  resolveSnippetVars: (text: string) => string
  insertQuickReply: (reply: string) => void
  openReplySnippetEditor: (snippet?: InboxReplySnippetDto | null) => void
  saveReplySnippet: (businessLineId: string) => Promise<void>
  deleteReplySnippet: () => Promise<boolean>
}

type UseReplySnippetsInput = {
  businessLineId: string | undefined
  selectedPersonName: string | undefined
  selectedAccountName: string | undefined
  selectedId: string
  /** Ref to the composer textarea, used to focus after inserting a snippet. */
  messageDraftRef: React.RefObject<HTMLTextAreaElement>
  messageDraftLiveRef: React.MutableRefObject<string>
  draftsByConversationRef: React.MutableRefObject<Map<string, string>>
  setMessageDraft: React.Dispatch<React.SetStateAction<string>>
}

export function useReplySnippets({
  businessLineId,
  selectedPersonName,
  selectedAccountName,
  selectedId,
  messageDraftRef,
  messageDraftLiveRef,
  draftsByConversationRef,
  setMessageDraft,
}: UseReplySnippetsInput): UseReplySnippetsReturn {
  const { t } = useTranslation()

  const [replySnippets, setReplySnippets] = useState<InboxReplySnippetDto[]>([])
  const [replySnippetsCanManage, setReplySnippetsCanManage] = useState(false)
  const [replySnippetsLoading, setReplySnippetsLoading] = useState(false)
  const [replySnippetsFailed, setReplySnippetsFailed] = useState(false)
  const [replySnippetsRetry, setReplySnippetsRetry] = useState(0)
  const [replySnippetManagerOpen, setReplySnippetManagerOpen] = useState(false)
  const [replySnippetFormOpen, setReplySnippetFormOpen] = useState(false)
  const [replySnippetEditing, setReplySnippetEditing] = useState<InboxReplySnippetDto | null>(null)
  const [replySnippetDeleteTarget, setReplySnippetDeleteTarget] = useState<InboxReplySnippetDto | null>(null)
  const [replySnippetSaving, setReplySnippetSaving] = useState(false)
  const [replySnippetError, setReplySnippetError] = useState('')
  const [replySnippetForm, setReplySnippetForm] = useState<{
    title: string
    category: InboxReplySnippetDto['category']
    bodyText: string
  }>({ title: '', category: 'general', bodyText: '' })
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false)
  const quickRepliesContainerRef = useRef<HTMLDivElement>(null)
  const quickRepliesKeyboardOpenRef = useRef(false)

  // Fetch snippets when the business line changes or on retry
  useEffect(() => {
    let active = true
    setReplySnippetManagerOpen(false)
    setReplySnippetEditing(null)
    setReplySnippetFormOpen(false)
    if (!businessLineId) {
      setReplySnippets([])
      setReplySnippetsCanManage(false)
      return
    }
    setReplySnippets([])
    setReplySnippetsCanManage(false)
    setReplySnippetsLoading(true)
    setReplySnippetsFailed(false)
    void api.inbox
      .replySnippets(businessLineId)
      .then((result) => {
        if (active) {
          setReplySnippets(result.data)
          setReplySnippetsCanManage(result.canManage)
        }
      })
      .catch(() => {
        if (active) {
          setReplySnippets([])
          setReplySnippetsFailed(true)
        }
      })
      .finally(() => {
        if (active) setReplySnippetsLoading(false)
      })
    return () => {
      active = false
    }
  }, [businessLineId, replySnippetsRetry])

  // Close quick replies when selected conversation or composer mode changes
  useEffect(() => {
    setQuickRepliesOpen(false)
  }, [selectedId])

  // Close quick replies when clicking outside the container
  useEffect(() => {
    if (!quickRepliesOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !quickRepliesContainerRef.current?.contains(event.target)) {
        setQuickRepliesOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [quickRepliesOpen])

  // Focus first button when opened via keyboard
  useEffect(() => {
    if (!quickRepliesOpen || !quickRepliesKeyboardOpenRef.current) return
    quickRepliesKeyboardOpenRef.current = false
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>('#inbox-quick-reply-options button')?.focus()
    })
  }, [quickRepliesOpen])

  const resolveSnippetVars = (text: string) =>
    text
      .replace(/\{\{nome\}\}/gi, selectedPersonName ?? '{{nome}}')
      .replace(/\{\{name\}\}/gi, selectedPersonName ?? '{{name}}')
      .replace(/\{\{empresa\}\}/gi, selectedAccountName ?? '{{empresa}}')
      .replace(/\{\{company\}\}/gi, selectedAccountName ?? '{{company}}')

  const insertQuickReply = (reply: string) => {
    const resolved = resolveSnippetVars(reply)
    const nextDraft = [messageDraftLiveRef.current.trimEnd(), resolved]
      .filter(Boolean)
      .join(messageDraftLiveRef.current.trim() ? '\n\n' : '')
    messageDraftLiveRef.current = nextDraft
    setMessageDraft(nextDraft)
    if (selectedId) draftsByConversationRef.current.set(selectedId, nextDraft)
    setQuickRepliesOpen(false)
    window.requestAnimationFrame(() => {
      messageDraftRef.current?.focus()
      messageDraftRef.current?.setSelectionRange(nextDraft.length, nextDraft.length)
    })
  }

  const openReplySnippetEditor = (snippet: InboxReplySnippetDto | null = null) => {
    setReplySnippetEditing(snippet)
    setReplySnippetFormOpen(true)
    setReplySnippetForm(
      snippet
        ? { title: snippet.title, category: snippet.category, bodyText: snippet.bodyText }
        : { title: '', category: 'general', bodyText: '' },
    )
    setReplySnippetError('')
  }

  const saveReplySnippet = async (currentBusinessLineId: string) => {
    if (!currentBusinessLineId) return
    setReplySnippetSaving(true)
    setReplySnippetError('')
    try {
      const result = replySnippetEditing
        ? await api.inbox.updateReplySnippet(replySnippetEditing.id, replySnippetForm)
        : await api.inbox.createReplySnippet({ businessLineId: currentBusinessLineId, ...replySnippetForm })
      setReplySnippets((current) =>
        [...current.filter((item) => item.id !== result.id), result].sort(
          (left, right) => left.category.localeCompare(right.category) || left.title.localeCompare(right.title),
        ),
      )
      setReplySnippetEditing(null)
      setReplySnippetFormOpen(false)
      setReplySnippetForm({ title: '', category: 'general', bodyText: '' })
    } catch (error) {
      setReplySnippetError(
        error instanceof ApiError && error.code === INBOX_REPLY_SNIPPET_ERROR_CODE.titleAlreadyExists
          ? t('inboxComposer.quickSnippetTitleDuplicate')
          : t('inboxComposer.quickSnippetSaveFailed'),
      )
    } finally {
      setReplySnippetSaving(false)
    }
  }

  const deleteReplySnippet = async (): Promise<boolean> => {
    if (!replySnippetDeleteTarget) return false
    await api.inbox.deleteReplySnippet(replySnippetDeleteTarget.id)
    setReplySnippets((current) => current.filter((item) => item.id !== replySnippetDeleteTarget.id))
    setReplySnippetDeleteTarget(null)
    return true
  }

  return {
    replySnippets,
    setReplySnippets,
    replySnippetsCanManage,
    replySnippetsLoading,
    replySnippetsFailed,
    replySnippetsRetry,
    setReplySnippetsRetry,
    replySnippetManagerOpen,
    setReplySnippetManagerOpen,
    replySnippetFormOpen,
    setReplySnippetFormOpen,
    replySnippetEditing,
    setReplySnippetEditing,
    replySnippetDeleteTarget,
    setReplySnippetDeleteTarget,
    replySnippetSaving,
    replySnippetError,
    setReplySnippetError,
    replySnippetForm,
    setReplySnippetForm,
    quickRepliesOpen,
    setQuickRepliesOpen,
    quickRepliesContainerRef,
    quickRepliesKeyboardOpenRef,
    resolveSnippetVars,
    insertQuickReply,
    openReplySnippetEditor,
    saveReplySnippet,
    deleteReplySnippet,
  }
}
