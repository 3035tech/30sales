export const EVO_TAG_ADD_EVENT = 'conversation.evolution_tag_add_requested' as const;
export const EVO_TAG_REMOVE_EVENT = 'conversation.evolution_tag_remove_requested' as const;
export const EVO_TAG_SYNC_AGGREGATE_TYPE = 'conversation' as const;
export const EVO_TAG_SYNC_MAX_ATTEMPTS = 5;
// Backoff in minutes after each failed attempt (index = attempts already made)
export const EVO_TAG_SYNC_BACKOFF_MINUTES = [2, 10, 30, 120] as const;
