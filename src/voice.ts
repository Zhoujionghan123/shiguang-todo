import { SpeechRecognition as NativeSpeech } from '@capacitor-community/speech-recognition'
import { isNativeApp } from './api'

interface BrowserRecognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
}
type RecognitionConstructor = new () => BrowserRecognition

const BrowserSpeech = (window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: RecognitionConstructor }).webkitSpeechRecognition

// Electron ships the Web Speech API without Google's speech service, so it never returns results there.
export const voiceSupported = isNativeApp || (!!BrowserSpeech && !window.desktop)

export interface VoiceSession { stop(): void; done: Promise<string> }

const BROWSER_ERRORS: Record<string, string> = {
  'not-allowed': '麦克风权限被拒绝，请在浏览器设置中允许使用麦克风',
  'service-not-allowed': '当前浏览器未开放语音识别服务',
  'audio-capture': '没有检测到可用的麦克风',
  network: '语音识别需要联网，请检查网络后重试',
}

function browserSession(onText: (text: string) => void): VoiceSession {
  const recognition = new BrowserSpeech!()
  recognition.lang = 'zh-CN'
  recognition.interimResults = true
  recognition.continuous = false
  let text = ''
  const done = new Promise<string>((resolve, reject) => {
    recognition.onresult = event => {
      text = Array.from(event.results, result => result[0].transcript).join('')
      onText(text)
    }
    recognition.onerror = event => {
      if (event.error === 'no-speech' || event.error === 'aborted') return
      reject(new Error(BROWSER_ERRORS[event.error] ?? '语音识别失败，请稍后重试'))
    }
    recognition.onend = () => resolve(text)
  })
  recognition.start()
  return { stop: () => recognition.stop(), done }
}

async function nativeSession(onText: (text: string) => void): Promise<VoiceSession> {
  const { available } = await NativeSpeech.available().catch(() => ({ available: false }))
  // Many Android phones sold in China ship without a system speech recognition service.
  if (!available) throw new Error('此设备没有可用的系统语音识别服务，请安装或启用语音输入服务后重试')
  let { speechRecognition } = await NativeSpeech.checkPermissions()
  if (speechRecognition !== 'granted') ({ speechRecognition } = await NativeSpeech.requestPermissions())
  if (speechRecognition !== 'granted') throw new Error('未获得麦克风与语音识别权限，请在系统设置中允许后重试')
  let text = ''
  let finish: (value: string) => void = () => {}
  const done = new Promise<string>(resolve => { finish = resolve })
  const partialListener = await NativeSpeech.addListener('partialResults', ({ matches }) => {
    if (matches?.[0]) { text = matches[0]; onText(text) }
  })
  const stateListener = await NativeSpeech.addListener('listeningState', ({ status }) => { if (status === 'stopped') finish(text) })
  const cleanup = () => Promise.all([partialListener.remove(), stateListener.remove()])
  const stop = () => { void NativeSpeech.stop().catch(() => {}).finally(() => finish(text)) }
  try {
    await NativeSpeech.start({ language: 'zh-CN', maxResults: 1, partialResults: true, popup: false })
  } catch {
    await cleanup()
    throw new Error('无法开始语音识别，请稍后重试')
  }
  void done.finally(() => { void cleanup() })
  return { stop, done }
}

export async function startVoice(onText: (text: string) => void): Promise<VoiceSession> {
  if (isNativeApp) return nativeSession(onText)
  if (!BrowserSpeech || window.desktop) throw new Error('当前环境不支持语音输入')
  return browserSession(onText)
}
