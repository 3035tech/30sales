import { Button, IconButton } from '../../components/ui/FormControls'
import { useEffect, useRef, useState } from 'react'
import { Check, Download, Eye, Pause, Play } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { MessageAttachmentDto } from '../../lib/api'
import { INBOX_AUDIO_PLAYER } from '../../lib/inboxConstants'

export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < INBOX_AUDIO_PLAYER.minimumSeconds) return INBOX_AUDIO_PLAYER.emptyTime
  const totalSeconds = Math.floor(seconds)
  const hours = Math.floor(totalSeconds / INBOX_AUDIO_PLAYER.secondsPerHour)
  const minutes = Math.floor(totalSeconds / INBOX_AUDIO_PLAYER.secondsPerMinute) % INBOX_AUDIO_PLAYER.secondsPerMinute
  const remainingSeconds = totalSeconds % INBOX_AUDIO_PLAYER.secondsPerMinute
  const formattedMinutes = hours > INBOX_AUDIO_PLAYER.minimumSeconds ? minutes.toString().padStart(INBOX_AUDIO_PLAYER.timeDigits, '0') : minutes.toString()
  const formattedSeconds = remainingSeconds.toString().padStart(INBOX_AUDIO_PLAYER.timeDigits, '0')
  return hours > INBOX_AUDIO_PLAYER.minimumSeconds ? `${hours}:${formattedMinutes}:${formattedSeconds}` : `${formattedMinutes}:${formattedSeconds}`
}

export function InboxAudioPlayer({ src, file, label, compact = false }: {
  src?: string
  file?: Blob
  label: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  const audioRef = useRef<HTMLAudioElement>(null)
  const waveformRequestRef = useRef(0)
  const [fileSrc, setFileSrc] = useState('')
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [playbackBlocked, setPlaybackBlocked] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [waveform, setWaveform] = useState<number[]>([])
  const [speed, setSpeed] = useState(1)

  useEffect(() => {
    if (!file) { setFileSrc(''); return }
    const url = URL.createObjectURL(file)
    setFileSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const audioSrc = src ?? fileSrc
  const waveformBars = compact ? INBOX_AUDIO_PLAYER.compactBars : INBOX_AUDIO_PLAYER.bars
  useEffect(() => {
    waveformRequestRef.current += 1
    setPlaying(false)
    setFailed(false)
    setPlaybackBlocked(false)
    setDuration(0)
    setCurrentTime(0)
    setWaveform([])
    setSpeed(1)
  }, [audioSrc])

  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = speed }, [speed])

  const loadWaveform = async () => {
    const audio = audioRef.current
    if (!audio || !audioSrc || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    const requestId = waveformRequestRef.current
    setDuration(audio.duration)
    // Decoding long recordings can allocate hundreds of megabytes. Keep playback
    // available for them and only build the detailed waveform for short clips.
    if (audio.duration > INBOX_AUDIO_PLAYER.maxWaveformDurationSeconds) return
    let context: AudioContext | null = null
    try {
      const response = await fetch(audioSrc)
      if (!response.ok) return
      const bytes = await response.arrayBuffer()
      context = new AudioContext()
      const decoded = await context.decodeAudioData(bytes)
      const channel = decoded.getChannelData(0)
      const samplesPerBar = Math.max(INBOX_AUDIO_PLAYER.minimumSampleCount, Math.floor(channel.length / waveformBars))
      const levels = Array.from({ length: waveformBars }, (_, index) => {
        const start = index * samplesPerBar
        const end = Math.min(channel.length, start + samplesPerBar)
        let peak = 0
        for (let sample = start; sample < end; sample += 1) peak = Math.max(peak, Math.abs(channel[sample] ?? 0))
        return Math.max(INBOX_AUDIO_PLAYER.minBarHeightPercent, Math.min(INBOX_AUDIO_PLAYER.maxBarHeightPercent, Math.round(peak * INBOX_AUDIO_PLAYER.maxBarHeightPercent)))
      })
      if (waveformRequestRef.current === requestId) setWaveform(levels)
    } catch {
      // The native audio element remains usable if waveform decoding is unsupported.
    } finally {
      if (context) void context.close()
    }
  }

  const togglePlayback = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      try { await audio.play(); setPlaying(true); setPlaybackBlocked(false) } catch { setPlaybackBlocked(true) }
    } else {
      audio.pause()
      setPlaying(false)
    }
  }

  const seek = (value: string) => {
    const nextTime = Number(value)
    if (audioRef.current && Number.isFinite(nextTime)) {
      try { audioRef.current.currentTime = nextTime } catch { return }
    }
    setCurrentTime(nextTime)
  }

  return <div className={`inbox-audio-player${compact ? ' is-compact' : ''}`} role="group" aria-label={label}>
    <audio ref={audioRef} src={audioSrc || undefined} preload="metadata" onLoadedMetadata={() => void loadWaveform()} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setFailed(true)} />
    <Button type="button" className="inbox-audio-play" onClick={() => void togglePlayback()} disabled={!audioSrc || failed} aria-label={playing ? t('inbox.audioPause') : t('inbox.audioPlay')}>
      {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
    </Button>
    <div className="inbox-audio-track">
      <div className="inbox-audio-waveform" aria-hidden="true" style={{ '--audio-progress': `${duration ? (currentTime / duration) * 100 : 0}%` } as React.CSSProperties}>
        {waveform.length ? waveform.map((height, index) => <span key={index} className={duration > 0 && index / waveformBars < currentTime / duration ? 'played' : ''} style={{ height: `${height}%` }} />) : <span className="inbox-audio-waveform-placeholder" />}
      </div>
      <input type="range" min={INBOX_AUDIO_PLAYER.minimumSeconds} max={duration || INBOX_AUDIO_PLAYER.fallbackSeekMaximumSeconds} step={INBOX_AUDIO_PLAYER.seekStepSeconds} value={Math.min(currentTime, duration || INBOX_AUDIO_PLAYER.minimumSeconds)} onChange={(event) => seek(event.currentTarget.value)} aria-label={t('inbox.audioSeek')} aria-valuetext={t('inbox.audioPosition', { current: formatAudioTime(currentTime), duration: formatAudioTime(duration) })} disabled={!audioSrc || failed || duration <= INBOX_AUDIO_PLAYER.minimumSeconds} style={{ '--audio-progress': `${duration ? (currentTime / duration) * 100 : 0}%` } as React.CSSProperties} />
      <div className="inbox-audio-time"><span>{formatAudioTime(currentTime)}</span><span>{formatAudioTime(duration)}</span></div>
    </div>
    {(failed || playbackBlocked) && <small className="inbox-audio-error">{t('inbox.audioUnavailable')}</small>}
    <button type="button" className="inbox-audio-speed" onClick={() => setSpeed((s) => s === 1 ? 1.5 : s === 1.5 ? 2 : 1)} aria-label={t('inbox.audioSpeed', { speed: speed === 1 ? '1×' : speed === 1.5 ? '1.5×' : '2×' })}>{speed === 1 ? '1×' : speed === 1.5 ? '1.5×' : '2×'}</button>
  </div>
}

export function InboxMediaAttachment({ attachment, label, sent, load, onOpen, onDownload }: {
  attachment: MessageAttachmentDto
  label: string
  sent: boolean
  load: (attachment: MessageAttachmentDto) => Promise<Blob>
  onOpen: (attachment: MessageAttachmentDto) => void
  onDownload: (attachment: MessageAttachmentDto) => void
}) {
  const { t } = useTranslation()
  const containerRef = useRef<HTMLDivElement>(null)
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const node = containerRef.current
    if (!node || src || failed || attachment.status !== 'available') return
    let cancelled = false
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      void load(attachment).then((blob) => {
        if (!cancelled) setSrc(URL.createObjectURL(blob))
      }).catch(() => { if (!cancelled) setFailed(true) })
    }, { rootMargin: '240px' })
    observer.observe(node)
    return () => { cancelled = true; observer.disconnect() }
  }, [attachment.id, attachment.status, failed, load, src])
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])
  const isSticker = attachment.mediaType === 'sticker'
  const isAudio = attachment.mediaType === 'audio'
  const isImage = !isSticker && (attachment.mediaType === 'image' || attachment.mimeType?.toLowerCase().startsWith('image/') === true)
  return <div className={`inbox-inline-image${isImage ? ' is-image' : ''}${isSticker ? ' is-sticker' : ''}${isAudio ? ' inbox-inline-audio' : ''}${sent ? ' is-sent' : ''}`} ref={containerRef}>
    {src && isSticker ? <img className="inbox-sticker-img" src={src} alt={label} loading="lazy" />
      : src && isImage ? <button type="button" className="inbox-inline-image-preview" onClick={() => onOpen(attachment)} aria-label={t('inbox.openAttachment', { name: attachment.fileName ?? label })}><img src={src} alt={attachment.fileName ?? label} loading="lazy" /><span className="inbox-inline-image-open"><Eye size={15} aria-hidden="true" />{t('inbox.viewAttachment')}</span></button>
      : src && attachment.mediaType === 'video' ? <video className="inbox-inline-video" src={src} controls preload="metadata" aria-label={attachment.fileName ?? label} />
      : src && isAudio ? <div className="inbox-inline-audio-row"><InboxAudioPlayer src={src} label={t('inbox.mediaTypes.audio')} compact /><a className="inbox-audio-download" href={src} download={attachment.fileName ?? 'audio'} aria-label={t('inbox.downloadAttachment', { name: t('inbox.mediaTypes.audio') })} title={t('inbox.download')}><Download size={15} aria-hidden="true" /></a></div>
      : <span className="inbox-inline-image-placeholder">{isAudio ? failed ? t('inbox.attachmentDownloadFailed') : t('inbox.mediaTypes.audio') : failed ? label : attachment.fileName ?? label}</span>}
    {!isAudio && !isSticker && <div className="inbox-inline-image-tools"><span>{attachment.fileName ?? label}</span><div className="inbox-inline-image-actions">{sent && <span className="inbox-attachment-sent"><Check size={12} aria-hidden="true" />{t('inbox.attachmentSent')}</span>}<IconButton label={t('inbox.downloadAttachment', { name: attachment.fileName ?? label })} onClick={() => onDownload(attachment)}><Download size={14} aria-hidden="true" /></IconButton></div></div>}
  </div>
}
