import type { KeyboardEvent } from 'react'
import { TAB_INDEX_FIRST, TAB_INDEX_NOT_FOUND, TAB_INDEX_STEP, TAB_LIST_SELECTOR, TAB_NAVIGATION_KEY } from './tabs.constants'

export function handleTabListKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const tabButtons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(TAB_LIST_SELECTOR)]
  const currentTab = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(TAB_LIST_SELECTOR) : null
  const currentIndex = currentTab ? tabButtons.indexOf(currentTab) : TAB_INDEX_NOT_FOUND
  if (currentIndex === TAB_INDEX_NOT_FOUND || tabButtons.length === TAB_INDEX_FIRST) return

  const direction = event.key === TAB_NAVIGATION_KEY.previous ? -TAB_INDEX_STEP : event.key === TAB_NAVIGATION_KEY.next ? TAB_INDEX_STEP : null
  const nextIndex = direction !== null
    ? (currentIndex + direction + tabButtons.length) % tabButtons.length
    : event.key === TAB_NAVIGATION_KEY.first
      ? TAB_INDEX_FIRST
      : event.key === TAB_NAVIGATION_KEY.last
        ? tabButtons.length - TAB_INDEX_STEP
        : null

  if (nextIndex === null) return
  event.preventDefault()
  const nextTab = tabButtons[nextIndex]
  nextTab?.focus()
  nextTab?.click()
}
