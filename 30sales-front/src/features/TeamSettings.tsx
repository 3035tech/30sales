import { Button, SelectField, TextField } from '../components/ui/FormControls'
import { PaginationPages } from '../components/ui/PaginationPages'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Mail, RefreshCw, RotateCw, Trash2, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { Modal } from '../components/ui/Modal'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { api, type BusinessLineDto, type TeamInvitationDto, type TeamMemberDto } from '../lib/api'
import { roleNames, type OrganizationRole } from '../lib/permissions'
import { ORGANIZATION_ROLE } from '../lib/authorizationConstants'

const TEAM_INVITATION_PAGE_SIZE = 50
const ORGANIZATION_WIDE_INVITATION_ROLES = [ORGANIZATION_ROLE.admin, ORGANIZATION_ROLE.manager] as const

export function TeamSettings({ organizationId, canManageTeam, isSuperAdmin = false }: { organizationId: string; canManageTeam: boolean; isSuperAdmin?: boolean }) {
  const { t, i18n } = useTranslation()
  const [members, setMembers] = useState<TeamMemberDto[]>([])
  const [invitations, setInvitations] = useState<TeamInvitationDto[]>([])
  const [invitationSearch, setInvitationSearch] = useState('')
  const [debouncedInvitationSearch, setDebouncedInvitationSearch] = useState('')
  const [invitationOffset, setInvitationOffset] = useState(0)
  const [invitationTotal, setInvitationTotal] = useState(0)
  const [invitationHasNextPage, setInvitationHasNextPage] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrganizationRole>(ORGANIZATION_ROLE.sdr)
  const [businessLineId, setBusinessLineId] = useState('')
  const [businessLines, setBusinessLines] = useState<BusinessLineDto[]>([])
  const [businessLinesLoading, setBusinessLinesLoading] = useState(false)
  const [businessLinesLoadFailed, setBusinessLinesLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [invitationLoadError, setInvitationLoadError] = useState(false)
  const [resendingId, setResendingId] = useState('')
  const [inviteError, setInviteError] = useState(false)
  const [invitationToCancel, setInvitationToCancel] = useState<TeamInvitationDto | null>(null)
  const [invitationToDelete, setInvitationToDelete] = useState<TeamInvitationDto | null>(null)
  const [memberToRemove, setMemberToRemove] = useState<TeamMemberDto | null>(null)
  const [cancelingId, setCancelingId] = useState('')
  const [deletingInvitationId, setDeletingInvitationId] = useState('')
  const [removingId, setRemovingId] = useState('')
  const refreshRevision = useRef(0)

  const refresh = async () => {
    const revision = refreshRevision.current + 1
    refreshRevision.current = revision
    setLoading(true)
    setLoadError(false)
    setInvitationLoadError(false)
    const invitationRequest = isSuperAdmin
      ? api.team.listInvitationRecords({ organizationId, search: debouncedInvitationSearch.trim() || undefined, limit: TEAM_INVITATION_PAGE_SIZE, offset: invitationOffset })
      : api.team.listInvitations(organizationId)
    const [membersResult, invitationsResult] = await Promise.all([api.team.listMembers(organizationId, isSuperAdmin), invitationRequest])
    if (revision !== refreshRevision.current) return
    setLoading(false)
    if (membersResult.error) setLoadError(true)
    else setMembers(membersResult.data ?? [])
    if (invitationsResult.error) setInvitationLoadError(true)
    else {
      if ('pagination' in invitationsResult && invitationsResult.pagination && invitationsResult.pagination.offset >= invitationsResult.pagination.total && invitationsResult.pagination.offset > 0) {
        setInvitationOffset(Math.max(0, invitationsResult.pagination.offset - TEAM_INVITATION_PAGE_SIZE))
        return
      }
      setInvitations(invitationsResult.data ?? [])
      if ('pagination' in invitationsResult) {
        setInvitationTotal(invitationsResult.pagination?.total ?? 0)
        setInvitationHasNextPage(invitationsResult.pagination?.hasNextPage ?? false)
      } else {
        setInvitationTotal(invitationsResult.data?.length ?? 0)
        setInvitationHasNextPage(false)
      }
    }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedInvitationSearch(invitationSearch), isSuperAdmin ? 250 : 0)
    return () => window.clearTimeout(timer)
  }, [invitationSearch, isSuperAdmin])
  useEffect(() => { void refresh() }, [organizationId, isSuperAdmin, debouncedInvitationSearch, invitationOffset])
  useEffect(() => {
    if (!isSuperAdmin) { setBusinessLines([]); return }
    if (!inviteOpen) return
    let active = true
    setBusinessLinesLoading(true)
    setBusinessLinesLoadFailed(false)
    api.businessLines.list().then(({ data }) => {
      if (active) setBusinessLines(data.filter((line) => line.status === 'active'))
    }).catch(() => { if (active) setBusinessLinesLoadFailed(true) }).finally(() => { if (active) setBusinessLinesLoading(false) })
    return () => { active = false }
  }, [organizationId, isSuperAdmin, inviteOpen])

  const invite = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setInviteError(false)
    try {
      const result = await api.team.invite({ email, role, organizationId, usePlatformAdmin: isSuperAdmin, ...(isSuperAdmin && !ORGANIZATION_WIDE_INVITATION_ROLES.includes(role as typeof ORGANIZATION_WIDE_INVITATION_ROLES[number]) ? { businessLineId } : {}) })
      if (result.error || !result.emailSent) {
        setInviteError(true)
        notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.inviteFailed'))
        void refresh()
        return
      }
      setEmail('')
      setBusinessLineId('')
      setInviteOpen(false)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('team.invited', { email }))
      void refresh()
    } catch {
      setInviteError(true)
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.inviteFailed'))
      void refresh()
    } finally {
      setBusy(false)
    }
  }

  const labelRole = (value: string) => {
    const knownRole = roleNames.find((candidate) => candidate === value)
    return knownRole ? t(`roles.${knownRole}`) : value
  }

  const invitationStatus = (invitation: TeamInvitationDto) => {
    if (invitation.status === 'pending' && Date.parse(invitation.expiresAt) <= Date.now()) return 'expired'
    return invitation.status
  }

  const resendInvitation = async (invitation: TeamInvitationDto) => {
    const invitationRole = roleNames.find((candidate) => candidate === invitation.role)
    if (!invitationRole || resendingId) return
    setResendingId(invitation.id)
    try {
      const result = await api.team.resendInvitation({ organizationId, id: invitation.id, email: invitation.email, role: invitationRole, usePlatformAdmin: isSuperAdmin })
      if (result.error || !result.emailSent) { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.invitationResendFailed')); void refresh(); return }
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('team.invitationResent', { email: invitation.email }))
      void refresh()
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.invitationResendFailed'))
      void refresh()
    } finally {
      setResendingId('')
    }
  }

  const cancelInvitation = async (): Promise<boolean> => {
    if (!invitationToCancel || cancelingId) return false
    const invitation = invitationToCancel
    setCancelingId(invitation.id)
    try {
      const result = await api.team.cancelInvitation({ organizationId, id: invitation.id, usePlatformAdmin: isSuperAdmin })
      if (result.error) { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.invitationCancelFailed')); void refresh(); return false }
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('team.invitationCanceledFor', { email: invitation.email }))
      setInvitationToCancel(null)
      void refresh()
      return true
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.invitationCancelFailed'))
      void refresh()
      return false
    } finally {
      setCancelingId('')
    }
  }

  const deleteInvitationRecord = async (): Promise<boolean> => {
    if (!invitationToDelete || deletingInvitationId) return false
    const invitation = invitationToDelete
    setDeletingInvitationId(invitation.id)
    try {
      const result = await api.team.deleteInvitationRecord({ organizationId, id: invitation.id })
      if (result.error) {
        notifySystemAlert(SYSTEM_ALERT_KIND.error, t(result.error.code === 'PLATFORM_INVITATION_NOT_DELETABLE' ? 'team.invitationDeleteRequiresRevocation' : 'team.invitationDeleteFailed'))
        void refresh()
        return false
      }
      setInvitationToDelete(null)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('team.invitationDeletedFor', { email: invitation.email }))
      void refresh()
      return true
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.invitationDeleteFailed'))
      void refresh()
      return false
    } finally {
      setDeletingInvitationId('')
    }
  }

  const removeMember = async (): Promise<boolean> => {
    if (!memberToRemove || removingId) return false
    const member = memberToRemove
    setRemovingId(member.id)
    try {
      const result = await api.team.removeMember({ organizationId, id: member.id, usePlatformAdmin: isSuperAdmin })
      if (result.error) { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.memberRemoveFailed')); void refresh(); return false }
      setMemberToRemove(null)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('team.memberRemoved', { name: member.user.name }))
      void refresh()
      return true
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('team.memberRemoveFailed'))
      void refresh()
      return false
    } finally {
      setRemovingId('')
    }
  }

  return <div className="team-page">
    <div className="section-head"><div><p className="eyebrow">{t('team.eyebrow')}</p><h2>{t('team.title')}</h2><p className="muted">{t('team.hint')}</p></div><Button className="refresh" onClick={() => void refresh()} aria-label={t('team.refresh')}><RefreshCw size={16} /></Button></div>
    <div className="team-grid">
      <section className="team-panel"><div className="panel-heading"><span className="card-icon"><Users size={18} /></span><div><h3>{t('team.members')}</h3><p>{(loading || loadError) && members.length === 0 ? t('team.memberCountUnavailable') : t('team.memberCount', { count: members.length })}</p></div></div>
        {loadError && members.length > 0 && <WorkspaceState kind="error" compact message={t('team.loadFailed')} detail={t('table.resultsRetained')} />}
        {loading && members.length > 0 && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
        {loading && members.length === 0 ? <div className="member-list team-sk-members" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <div key={i} className="member-row team-member-row team-sk-row"><span className="skeleton team-sk-avatar" /><div><span className="skeleton team-sk-name" style={{ width: `${[65, 78, 60][i]}%` }} /><span className="skeleton team-sk-email" style={{ width: `${[75, 85, 70][i]}%` }} /></div><span className="skeleton team-sk-badge" /></div>)}</div> : loadError && members.length === 0 ? <WorkspaceState kind="error" message={t('team.loadFailed')} /> : members.length === 0 ? <WorkspaceState kind="empty" message={t('team.empty')} /> : <div className="member-list">{members.map((member) => <div className="member-row team-member-row" key={member.id}><span className="avatar">{member.user.name.slice(0, 1)}</span><span className="member-person"><strong>{member.user.name}</strong><small>{member.user.email}</small></span><span className="role-badge">{member.role.split(',').map(labelRole).join(', ')}</span>{canManageTeam && !member.role.split(',').includes(ORGANIZATION_ROLE.owner) && <Button type="button" className="member-remove" disabled={Boolean(removingId || cancelingId)} aria-label={`${t('team.removeMember')}: ${member.user.name}`} onClick={() => setMemberToRemove(member)}><Trash2 size={15} aria-hidden="true" /><span>{t('team.removeMember')}</span></Button>}</div>)}</div>}
        <div className="team-invitations"><div className="team-invitations-heading"><h4>{t('team.invitations')}</h4>{(isSuperAdmin ? invitationTotal : invitations.length) > 0 && <span className="team-invitation-count">{isSuperAdmin ? invitationTotal : invitations.length}</span>}</div>
        {isSuperAdmin && <label className="team-invitation-search"><span>{t('team.searchInvitations')}</span><TextField type="search" value={invitationSearch} onChange={(event) => { setInvitationSearch(event.target.value); setInvitationOffset(0) }} placeholder={t('team.searchInvitationsPlaceholder')} /></label>}
        {loading && invitations.length === 0 ? <div className="member-list team-sk-members" aria-hidden="true">{Array.from({ length: 2 }, (_, i) => <div key={i} className="member-row team-sk-row"><div className="member-person"><span className="skeleton team-sk-name" style={{ width: `${[72, 65][i]}%` }} /><span className="skeleton team-sk-email" style={{ width: `${[85, 90][i]}%` }} /></div><span className="skeleton team-sk-badge" /></div>)}</div> : invitationLoadError ? <WorkspaceState kind="error" compact message={t('team.invitationLoadFailed')}><Button type="button" className="team-invitation-retry" disabled={loading} onClick={() => void refresh()}>{loading ? t('table.refreshingResults') : t('team.refresh')}</Button></WorkspaceState> : invitations.length === 0 ? <WorkspaceState kind="empty" compact message={t('team.invitationsEmpty')} /> : <><p className="team-delivery-note">{t('team.deliveryNote')}</p><div className="member-list">{invitations.map((invitation) => {
            const status = invitationStatus(invitation)
            const canResend = (status === 'pending' || status === 'expired') && roleNames.some((candidate) => candidate === invitation.role)
            const canCancel = status === 'pending' || status === 'expired'
            const canDelete = isSuperAdmin && (status === 'expired' || status === 'canceled' || status === 'rejected')
            return <div className="member-row team-invitation-row" key={invitation.id}>
              <span className="member-person">
                <strong>{invitation.email}</strong>
                <small>{invitation.role ? labelRole(invitation.role) : t('team.role')}{invitation.businessLineName ? ` · ${t('businessLines.title')}: ${invitation.businessLineName}` : ''} · {t('team.invitationCreatedAt', { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short' }).format(new Date(invitation.createdAt)) })} · {t('team.invitationExpiresAt', { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short' }).format(new Date(invitation.expiresAt)) })}</small>
              </span>
              <span className={`role-badge invitation-status ${status}`}>{t(`team.invitation${status.charAt(0).toUpperCase()}${status.slice(1)}`)}</span>
              {canResend && <Button type="button" className="invitation-resend" disabled={Boolean(resendingId || cancelingId || deletingInvitationId || loading)} aria-label={`${t('team.resendInvitation')}: ${invitation.email}`} onClick={() => void resendInvitation(invitation)}>
                {resendingId === invitation.id ? <RefreshCw size={15} className="is-spinning" aria-hidden="true" /> : <RotateCw size={15} aria-hidden="true" />}
                <span>{resendingId === invitation.id ? t('team.resendingInvitation') : t('team.resendInvitation')}</span>
              </Button>}
              {canCancel && canManageTeam && <Button type="button" className="invitation-cancel" disabled={Boolean(resendingId || cancelingId || deletingInvitationId || loading)} aria-label={`${t('team.cancelInvitation')}: ${invitation.email}`} onClick={() => setInvitationToCancel(invitation)}><Trash2 size={15} aria-hidden="true" /><span>{t('team.cancelInvitation')}</span></Button>}
              {canDelete && <Button type="button" className="invitation-delete" disabled={Boolean(resendingId || cancelingId || deletingInvitationId || loading)} aria-label={`${t('team.deleteInvitationRecord')}: ${invitation.email}`} onClick={() => setInvitationToDelete(invitation)}><Trash2 size={15} aria-hidden="true" /><span>{t('team.deleteInvitationRecord')}</span></Button>}
            </div>
          })}</div></>}
        </div>
        {isSuperAdmin && invitationTotal > 0 && <footer className="team-invitation-pagination"><span>{t('table.range', { from: invitationTotal ? invitationOffset + 1 : 0, to: Math.min(invitationOffset + invitations.length, invitationTotal), total: invitationTotal })}</span><div><Button type="button" aria-label={t('table.previous')} disabled={loading || invitationOffset === 0} onClick={() => setInvitationOffset((offset) => Math.max(0, offset - TEAM_INVITATION_PAGE_SIZE))}><ChevronLeft size={16} aria-hidden="true" /></Button><PaginationPages page={Math.floor(invitationOffset / TEAM_INVITATION_PAGE_SIZE) + 1} pageCount={Math.max(1, Math.ceil(invitationTotal / TEAM_INVITATION_PAGE_SIZE))} onPageChange={(page) => setInvitationOffset((page - 1) * TEAM_INVITATION_PAGE_SIZE)} disabled={loading} /><Button type="button" aria-label={t('table.next')} disabled={loading || !invitationHasNextPage} onClick={() => setInvitationOffset((offset) => offset + TEAM_INVITATION_PAGE_SIZE)}><ChevronRight size={16} aria-hidden="true" /></Button></div></footer>}
      </section>
      <section className="team-panel invite-panel"><div className="panel-heading"><span className="card-icon"><Mail size={18} /></span><div><h3>{t('team.inviteTitle')}</h3><p>{t('team.inviteHint')}</p></div></div><Button variant="primary" type="button" onClick={() => setInviteOpen(true)}><Mail size={16} />{t('team.sendInvite')}</Button></section>
    </div>
    <Modal open={inviteOpen} onOpenChange={(open) => { setInviteOpen(open); if (open) setInviteError(false) }} title={t('team.inviteTitle')} description={t('team.inviteHint')} closeLabel={t('common.close')} className="team-invite-modal"><form className="invite-form" onSubmit={invite}>{inviteError && <p className="team-invite-error" role="alert">{t('team.inviteFailedDetail')}</p>}<label>{t('common.email')}<TextField type="email" normalize="email" value={email} onChange={(event) => { setEmail(event.target.value); setInviteError(false) }} placeholder={t('team.emailPlaceholder')} required /></label><label>{t('team.role')}<SelectField value={role} onChange={(event) => { const selectedRole = roleNames.find((candidate) => candidate === event.target.value); if (selectedRole) { setRole(selectedRole); setBusinessLineId(''); setInviteError(false) } }}>{roleNames.filter((candidate) => candidate !== ORGANIZATION_ROLE.owner).map((candidate) => <option key={candidate} value={candidate}>{t(`roles.${candidate}`)}</option>)}</SelectField></label>{isSuperAdmin && (ORGANIZATION_WIDE_INVITATION_ROLES.includes(role as typeof ORGANIZATION_WIDE_INVITATION_ROLES[number]) ? <p className="muted">{t('team.organizationWideRoleHint')}</p> : <label>{t('businessLines.title')}<SelectField value={businessLineId} onChange={(event) => { setBusinessLineId(event.target.value); setInviteError(false) }} required disabled={businessLinesLoading || businessLinesLoadFailed}><option value="">{businessLinesLoading ? t('common.loading') : t('businessLines.selectForInvite')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField>{businessLinesLoadFailed && <small role="alert">{t('businessLines.loadFailed')}</small>}</label>)}<Button variant="primary" disabled={busy || (isSuperAdmin && (businessLinesLoading || businessLinesLoadFailed || (!ORGANIZATION_WIDE_INVITATION_ROLES.includes(role as typeof ORGANIZATION_WIDE_INVITATION_ROLES[number]) && !businessLineId)))}>{busy ? t('team.sending') : t('team.sendInvite')}<ArrowRight size={16} /></Button></form></Modal>
    <ConfirmDialog open={Boolean(invitationToCancel)} onOpenChange={(open) => { if (!open && !cancelingId) setInvitationToCancel(null) }} title={t('team.cancelInvitation')} description={t('team.cancelInvitationConfirm', { email: invitationToCancel?.email ?? '' })} confirmLabel={cancelingId ? t('team.cancelingInvitation') : t('team.confirmCancelInvitation')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={cancelInvitation} />
    <ConfirmDialog open={Boolean(invitationToDelete)} onOpenChange={(open) => { if (!open && !deletingInvitationId) setInvitationToDelete(null) }} title={t('team.deleteInvitationRecord')} description={t('team.deleteInvitationRecordConfirm', { email: invitationToDelete?.email ?? '' })} confirmLabel={deletingInvitationId ? t('team.deletingInvitationRecord') : t('team.deleteInvitationRecord')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={deleteInvitationRecord} />
    <ConfirmDialog open={Boolean(memberToRemove)} onOpenChange={(open) => { if (!open && !removingId) setMemberToRemove(null) }} title={t('team.removeMember')} description={t('team.removeMemberConfirm', { name: memberToRemove?.user.name ?? '' })} confirmLabel={removingId ? t('team.removingMember') : t('team.removeMember')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={removeMember} />
    <p className="footer-note"><span className="dot" />{t('team.verifyNote')}</p>
  </div>
}
