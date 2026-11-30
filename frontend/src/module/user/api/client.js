const BASE = '/api/v1'
const TIMEOUT = 20_000

// The access token is only kept in memory. The refresh token is in a cookie that scripts cannot read.
let accessToken = null
let refreshing = null
let onSessionEnd = () => {}

export const setSessionEndHandler = (handler) => { onSessionEnd = handler }

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? '')
    this.status = status // 0 means the server could not be reached
    this.code = body?.error?.code
    this.details = body?.error?.details
  }
}

/** Browser storage can be blocked, so the website must also work without it. */
export const storage = {
  get(key) { try { return localStorage.getItem(key) } catch { return null } },
  set(key, value) { try { localStorage.setItem(key, value) } catch { /* not saved */ } },
  remove(key) { try { localStorage.removeItem(key) } catch { /* nothing was saved */ } },
}

/** A key that is unique enough for one user's retries. Not for secrets. */
export const uniqueKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`

/** Identifies this browser for the referral checks. It contains nothing about the device or its owner. */
function getDeviceId() {
  let id = storage.get('device_id')
  if (!id) {
    id = uniqueKey()
    storage.set('device_id', id)
  }
  return id
}

async function send(method, path, body, timeout = TIMEOUT) {
  const isForm = body instanceof FormData
  let response
  let data = null
  try {
    response = await fetch(BASE + path, {
      method,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(timeout),
      headers: {
        'x-client': 'web',
        ...(accessToken && { authorization: `Bearer ${accessToken}` }),
        ...(body && !isForm && { 'content-type': 'application/json' }),
      },
      body: isForm ? body : body && JSON.stringify(body),
    })
    if (response.status !== 204) data = await response.json()
  } catch {
    // No response at all. A response that isn't JSON, such as a proxy error page, keeps its status below.
    if (!response || response.ok) throw new ApiError(0)
  }
  if (!response.ok) throw new ApiError(response.status, data)
  return data
}

function saveToken(tokens) {
  accessToken = tokens.accessToken
  storage.set('signed_in', '1')
}

export function clearSession() {
  accessToken = null
  storage.remove('signed_in')
}

/** Several requests can find the token expired together. They all share one refresh. */
function refresh() {
  refreshing ??= (async () => {
    accessToken = null
    saveToken(await send('POST', '/auth/refresh', {}))
  })().finally(() => { refreshing = null })
  return refreshing
}

/** Returns true if there was a session to restore. The saved flag stops guests sending a request that would fail. */
export async function restoreSession() {
  if (!storage.get('signed_in')) return false
  await refresh()
  return true
}

async function request(method, path, body, timeout) {
  if (refreshing) await refreshing.catch(() => {})
  const usedToken = accessToken
  try {
    return await send(method, path, body, timeout)
  } catch (error) {
    if (error.code === 'ACCOUNT_SUSPENDED') onSessionEnd(error)
    if (error.status !== 401 || !usedToken) throw error
    try {
      // Another request may have refreshed the token while this one was waiting.
      if (accessToken === usedToken) await refresh()
    } catch (refreshError) {
      // Losing the connection is not a sign-out, so only end the session if the server refuses it.
      if (refreshError.status === 401) onSessionEnd(refreshError)
      throw refreshError
    }
    return send(method, path, body, timeout)
  }
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
  put: (path, body = {}) => request('PUT', path, body),
  patch: (path, body = {}) => request('PATCH', path, body),
  del: (path) => request('DELETE', path),
  upload(file, purpose) {
    const form = new FormData()
    form.append('purpose', purpose)
    form.append('file', file)
    return request('POST', '/media', form, 180_000)
  },
}

export async function verifyOtp(challengeId, code) {
  saveToken(await send('POST', '/auth/otp/verify', { challengeId, code, deviceId: getDeviceId() }))
}

/** Builds a query string without the empty values. */
export function query(values) {
  const params = new URLSearchParams(Object.entries(values).filter(([, v]) => v !== undefined && v !== null && v !== ''))
  return params.size ? `?${params}` : ''
}
