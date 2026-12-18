import { Component, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'
import { WorkspaceState } from './WorkspaceState'
import './AppLoadErrorBoundary.css'

type BoundaryState = { hasError: boolean }
type BoundaryProps = { children: ReactNode; title: string; description: string; reloadLabel: string }

class Boundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { hasError: false }

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true }
  }

  render() {
    if (this.state.hasError) {
      return <main className="app-load-error" role="alert">
        <section>
          <img className="app-load-error-illustration" src="/illustrations/support-recovery.webp" alt="" aria-hidden="true" />
          <h1>{this.props.title}</h1>
          <p>{this.props.description}</p>
          <Button className="app-load-error-reload" type="button" onClick={() => window.location.reload()}>{this.props.reloadLabel}</Button>
        </section>
      </main>
    }

    return this.props.children
  }
}

function isChunkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return /dynamically imported module|Loading chunk|Failed to fetch/i.test(msg)
}

type WorkspaceBoundaryState = { hasError: boolean; chunkError: boolean }
type WorkspaceBoundaryProps = { children: ReactNode; title: string; description: string; tryAgainLabel: string; reloadLabel: string; reloadTitle: string; reloadDescription: string }

class WorkspaceBoundary extends Component<WorkspaceBoundaryProps, WorkspaceBoundaryState> {
  state: WorkspaceBoundaryState = { hasError: false, chunkError: false }

  static getDerivedStateFromError(error: unknown): WorkspaceBoundaryState {
    return { hasError: true, chunkError: isChunkError(error) }
  }

  render() {
    if (this.state.hasError) {
      if (this.state.chunkError) {
        return <WorkspaceState kind="error" message={this.props.reloadTitle} detail={this.props.reloadDescription}>
          <Button type="button" onClick={() => window.location.reload()}>{this.props.reloadLabel}</Button>
        </WorkspaceState>
      }
      return <WorkspaceState kind="error" message={this.props.title} detail={this.props.description}>
        <Button type="button" onClick={() => this.setState({ hasError: false, chunkError: false })}>{this.props.tryAgainLabel}</Button>
      </WorkspaceState>
    }

    return this.props.children
  }
}

export function AppLoadErrorBoundary({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return <Boundary title={t('common.loadErrorTitle')} description={t('common.loadErrorDescription')} reloadLabel={t('common.reloadPage')}>
    {children}
  </Boundary>
}

export function WorkspaceErrorBoundary({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return <WorkspaceBoundary title={t('common.workspaceErrorTitle')} description={t('common.workspaceErrorDescription')} tryAgainLabel={t('common.tryAgain')} reloadLabel={t('common.reloadPage')} reloadTitle={t('common.loadErrorTitle')} reloadDescription={t('common.loadErrorDescription')}>
    {children}
  </WorkspaceBoundary>
}
