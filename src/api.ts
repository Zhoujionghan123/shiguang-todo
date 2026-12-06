import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'

const changes = new BroadcastChannel('shiguang:changes')
let sessionVersion = 0

export const isNativeApp = Capacitor.isNativePlatform()
const SERVER_KEY = 'shiguang.server'
const TOKEN_KEY = 'shiguang.token'
let serverOrigin = ''
let sessionToken: string | null = null
let tokenWrite: Promise<void> = Promise.resolve()

export async function loadNativeConnection() {
  if (!isNativeApp) return
  const [server, token] = await Promise.all([Preferences.get({ key: SERVER_KEY }), Preferences.get({ key: TOKEN_KEY })])
  serverOrigin = server.value ?? ''
  sessionToken = token.value
}

export const serverAddress = () => serverOrigin

async function storeToken(token: string | null) {
  sessionToken = token
  tokenWrite = tokenWrite.catch(() => {}).then(async () => {
    if (token) await Preferences.set({ key: TOKEN_KEY, value: token })
    else await Preferences.remove({ key: TOKEN_KEY })
  })
  await tokenWrite
}

export function normalizeServerAddress(input: string) {
  const value = input.trim()
  let url: URL
  try { url = new URL(value.includes('://') ? value : `https://${value}`) } catch { throw new Error('请输入有效的服务器地址，例如 https://todo.example.com') }
  // iOS ATS and Android's default network policy block plain HTTP from the bundled app.
  if (url.protocol !== 'https:') throw new Error('App 只能连接 HTTPS 服务器地址')
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('只填写协议、域名和端口，不要包含路径或账号')
  return url.origin
}

export async function connectServer(input: string) {
  const origin = normalizeServerAddress(input)
  if (origin === serverOrigin) return
  let health: { service?: string } | null = null
  try {
    const response = await fetch(`${origin}/api/health`, { credentials: 'omit', signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error('Health check failed')
    health = await response.json()
  } catch { throw new Error('无法连接该服务器，请检查地址、网络与 HTTPS 证书') }
  if (health?.service !== 'shiguang-todo') throw new Error('该地址不是拾光待办服务端')
  invalidateSessionRequests()
  await storeToken(null)
  await Preferences.set({ key: SERVER_KEY, value: origin })
  serverOrigin = origin
}

export function invalidateSessionRequests() {
  sessionVersion++
}

export function subscribeToChanges(listener: (kind: 'data' | 'auth') => void) {
  const receive = (event: MessageEvent) => {
    if (event.data === 'data' || event.data === 'auth') listener(event.data)
  }
  changes.addEventListener('message', receive)
  return () => changes.removeEventListener('message', receive)
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const version = sessionVersion
  const origin = serverOrigin
  if (isNativeApp && !serverOrigin) throw new ApiError('请先设置服务器地址', 0)
  const tokenHeaders: Record<string, string> = isNativeApp ? { 'X-Shiguang-Auth': 'token', ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}) } : {}
  const response = await fetch(`${origin}/api${path}`, {
    credentials: isNativeApp ? 'omit' : 'same-origin',
    ...options,
    headers: { 'Content-Type': 'application/json', ...tokenHeaders, ...options.headers },
  }).catch(() => undefined)
  const body = response ? await response.json().catch(() => null) : null
  if (version !== sessionVersion || origin !== serverOrigin) throw new ApiError('会话或服务器已更改，请重新操作', 0)
  if (isNativeApp && path === '/auth/logout') await storeToken(null)
  if (!response || !body) throw new ApiError('服务暂时不可用，请检查服务端是否已启动及网络连接', response?.status ?? 0)
  if (!response.ok) {
    if (response.status === 401 && isNativeApp && !['/auth/login', '/auth/register'].includes(path)) await storeToken(null)
    if (response.status === 401 && !path.startsWith('/auth/') && version === sessionVersion) window.dispatchEvent(new Event('session-expired'))
    throw new ApiError(body.message || '操作未完成，请稍后重试', response.status)
  }
  if (isNativeApp && typeof body.token === 'string') {
    await storeToken(body.token)
    delete body.token
  }
  if (version !== sessionVersion || origin !== serverOrigin) throw new ApiError('会话或服务器已更改，请重新操作', 0)
  if (['POST', 'PATCH', 'DELETE'].includes(options.method || 'GET')) {
    changes.postMessage(path.startsWith('/auth/') ? 'auth' : 'data')
  }
  return body as T
}
export const json = (method: string, data: unknown = {}) => ({ method, body: JSON.stringify(data) })
