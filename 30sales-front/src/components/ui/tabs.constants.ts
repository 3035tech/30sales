export const TAB_NAVIGATION_KEY = {
  previous: 'ArrowLeft',
  next: 'ArrowRight',
  first: 'Home',
  last: 'End',
} as const

export const TAB_LIST_SELECTOR = '[role="tab"]' as const
export const TAB_INDEX_STEP = 1 as const
export const TAB_INDEX_FIRST = 0 as const
export const TAB_INDEX_NOT_FOUND = -1 as const
