const changes = new BroadcastChannel('shiguang:changes')
let sessionVersion = 0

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
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  })
  const body = await response.json().catch(() => ({ message: '服务暂时不可用，请检查服务端是否已启动及网络连接' }))
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/') && version === sessionVersion) window.dispatchEvent(new Event('session-expired'))
    throw new ApiError(body.message || '操作未完成，请稍后重试', response.status)
  }
  if (['POST', 'PATCH', 'DELETE'].includes(options.method || 'GET')) {
    changes.postMessage(path.startsWith('/auth/') ? 'auth' : 'data')
  }
  return body as T
}
export const json = (method: string, data: unknown = {}) => ({ method, body: JSON.stringify(data) })
