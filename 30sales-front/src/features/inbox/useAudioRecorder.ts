import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { INBOX_AUDIO_PLAYER, INBOX_AUDIO_RECORDING } from '../../lib/inboxConstants'

const INBOX_MEDIA_LIMIT_BYTES = 16 * 1024 * 1024

export type UseAudioRecorderReturn = {
  audioRecording: boolean
  audioRecordingWaveform: number[]
  audioRecordingDuration: number
  startAudioRecording: () => Promise<void>
  stopAudioRecording: () => void
  /** Call on unmount / conversation-change to release microphone. */
  cancelAudioRecording: () => void
}

/**
 * Owns all state and logic for recording voice messages.
 *
 * @param onMediaReady   Called with the finished File when recording stops normally.
 * @param onError        Called with a translated error key-or-message when something goes wrong.
 * @param messageDraftTrimmed The current composer draft (trimmed) so we can warn about caption mismatch.
 */
export function useAudioRecorder(
  onMediaReady: (file: File) => void,
  onError: (message: string) => void,
  messageDraftTrimmed: string,
): UseAudioRecorderReturn {
  const { t } = useTranslation()

  const [audioRecording, setAudioRecording] = useState(false)
  const [audioRecordingDuration, setAudioRecordingDuration] = useState(0)
  const [audioRecordingWaveform, setAudioRecordingWaveform] = useState<number[]>([])

  const audioRecorderRef = useRef<MediaRecorder | null>(null)
  const audioStreamRef = useRef<MediaStream | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const audioBytesRecordedRef = useRef(0)
  const audioRecordingTooLargeRef = useRef(false)
  const audioAnalyserRef = useRef<AnalyserNode | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const audioAnimationRef = useRef<number | null>(null)
  const audioStartTimeRef = useRef(0)
  const audioCancelRequestedRef = useRef(false)

  // Keep a stable ref to the callbacks so the recorder onstop closure can read the latest values
  const onMediaReadyRef = useRef(onMediaReady)
  onMediaReadyRef.current = onMediaReady
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  const messageDraftTrimmedRef = useRef(messageDraftTrimmed)
  messageDraftTrimmedRef.current = messageDraftTrimmed

  const releaseAudioCapture = useCallback(() => {
    if (audioAnimationRef.current !== null) window.cancelAnimationFrame(audioAnimationRef.current)
    audioAnimationRef.current = null
    audioAnalyserRef.current = null
    audioStreamRef.current?.getTracks().forEach((track) => track.stop())
    audioStreamRef.current = null
    if (audioContextRef.current) void audioContextRef.current.close()
    audioContextRef.current = null
    setAudioRecording(false)
  }, [])

  const stopAudioRecording = useCallback(() => {
    if (audioRecorderRef.current?.state === 'recording') audioRecorderRef.current.stop()
  }, [])

  const cancelAudioRecording = useCallback(() => {
    audioCancelRequestedRef.current = true
    if (audioRecorderRef.current?.state === 'recording') audioRecorderRef.current.stop()
    audioStreamRef.current?.getTracks().forEach((track) => track.stop())
    if (audioAnimationRef.current !== null) window.cancelAnimationFrame(audioAnimationRef.current)
    if (audioContextRef.current) void audioContextRef.current.close()
  }, [])

  const startAudioRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onErrorRef.current(t('inboxComposer.audioRecordingUnavailable'))
      return
    }
    onErrorRef.current('')
    audioCancelRequestedRef.current = false
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = INBOX_AUDIO_RECORDING.mimeTypes.find((candidate) => MediaRecorder.isTypeSupported(candidate))
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: INBOX_AUDIO_RECORDING.audioBitsPerSecond,
      })
      audioStreamRef.current = stream
      audioRecorderRef.current = recorder
      audioChunksRef.current = []
      audioBytesRecordedRef.current = 0
      audioRecordingTooLargeRef.current = false
      audioStartTimeRef.current = Date.now()
      setAudioRecordingDuration(0)
      setAudioRecordingWaveform(
        Array.from({ length: INBOX_AUDIO_PLAYER.bars }, () => INBOX_AUDIO_RECORDING.minimumWaveformHeightPercent),
      )

      const context = new AudioContext()
      const analyser = context.createAnalyser()
      analyser.fftSize = INBOX_AUDIO_RECORDING.waveformSampleBytes
      context.createMediaStreamSource(stream).connect(analyser)
      audioContextRef.current = context
      audioAnalyserRef.current = analyser

      const sample = new Uint8Array(analyser.fftSize)
      let lastWaveformUpdate = 0

      const animateWaveform = (time: number) => {
        const activeAnalyser = audioAnalyserRef.current
        if (!activeAnalyser) return
        activeAnalyser.getByteTimeDomainData(sample)
        const amplitude = Math.sqrt(
          sample.reduce((sum, value) => sum + ((value - INBOX_AUDIO_RECORDING.sampleCenter) / INBOX_AUDIO_RECORDING.sampleCenter) ** 2, 0) / sample.length,
        )
        if (time - lastWaveformUpdate >= INBOX_AUDIO_RECORDING.waveformRefreshMilliseconds) {
          lastWaveformUpdate = time
          setAudioRecordingWaveform((current) => [
            ...current.slice(1),
            Math.max(
              INBOX_AUDIO_RECORDING.minimumWaveformHeightPercent,
              Math.min(
                INBOX_AUDIO_RECORDING.maximumWaveformHeightPercent,
                Math.round(amplitude * INBOX_AUDIO_RECORDING.maximumWaveformHeightPercent * INBOX_AUDIO_RECORDING.waveformAmplitudeScale),
              ),
            ),
          ])
          setAudioRecordingDuration((Date.now() - audioStartTimeRef.current) / INBOX_AUDIO_RECORDING.millisecondsPerSecond)
        }
        audioAnimationRef.current = window.requestAnimationFrame(animateWaveform)
      }
      audioAnimationRef.current = window.requestAnimationFrame(animateWaveform)

      recorder.ondataavailable = (event) => {
        if (event.data.size === 0) return
        audioBytesRecordedRef.current += event.data.size
        if (audioBytesRecordedRef.current > INBOX_MEDIA_LIMIT_BYTES) {
          audioRecordingTooLargeRef.current = true
          if (recorder.state === 'recording') recorder.stop()
          return
        }
        audioChunksRef.current.push(event.data)
      }

      recorder.onstop = () => {
        const chunks = audioChunksRef.current
        const recordedType = recorder.mimeType.split(';', 1)[0]?.toLowerCase() ?? ''
        const extension = INBOX_AUDIO_RECORDING.mimeTypeExtensions[recordedType as keyof typeof INBOX_AUDIO_RECORDING.mimeTypeExtensions]
        if (audioRecordingTooLargeRef.current) {
          onErrorRef.current(t('inboxComposer.mediaTooLarge'))
        } else if (!audioCancelRequestedRef.current && chunks.length && extension) {
          const recording = new Blob(chunks, { type: recordedType })
          const file = new File([recording], `${t('inboxComposer.voiceMessageFile')}.${extension}`, { type: recordedType })
          if (file.size <= INBOX_MEDIA_LIMIT_BYTES) {
            onMediaReadyRef.current(file)
            if (messageDraftTrimmedRef.current) onErrorRef.current(t('inboxComposer.audioCaptionUnsupported'))
          } else {
            onErrorRef.current(t('inboxComposer.mediaTooLarge'))
          }
        } else if (!audioCancelRequestedRef.current && chunks.length) {
          onErrorRef.current(t('inboxComposer.audioRecordingUnsupported'))
        }
        audioChunksRef.current = []
        releaseAudioCapture()
      }

      recorder.start()
      setAudioRecording(true)
    } catch {
      releaseAudioCapture()
      onErrorRef.current(t('inboxComposer.audioRecordingFailed'))
    }
  }, [t, releaseAudioCapture])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      audioCancelRequestedRef.current = true
      if (audioRecorderRef.current?.state === 'recording') audioRecorderRef.current.stop()
      audioStreamRef.current?.getTracks().forEach((track) => track.stop())
      if (audioAnimationRef.current !== null) window.cancelAnimationFrame(audioAnimationRef.current)
      if (audioContextRef.current) void audioContextRef.current.close()
    }
  }, [])

  return {
    audioRecording,
    audioRecordingWaveform,
    audioRecordingDuration,
    startAudioRecording,
    stopAudioRecording,
    cancelAudioRecording,
  }
}
