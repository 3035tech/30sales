export const OUTBOUND_AUDIO_TRANSCRIPTION_EVENT = 'message.outbound_audio_transcription_requested' as const;
export const OUTBOUND_AUDIO_TRANSCRIPTION_IDEMPOTENCY_PREFIX = 'outbound-audio-transcription:' as const;

export function outboundAudioTranscriptionIdempotencyKey(messageId: string): string {
  return `${OUTBOUND_AUDIO_TRANSCRIPTION_IDEMPOTENCY_PREFIX}${messageId}`;
}
