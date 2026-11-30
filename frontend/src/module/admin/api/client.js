const BASE = '/api/v1'

// The access token is only kept in memory. The refresh token is in a cookie that scripts cannot read.
let accessToken = null
let refreshing = null
let onSessionEnd = () => {}

export const setSessionEndHandler = (handler) => { onSessionEnd = handler }

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? 'The server could not be reached. Check your connection and try again.')
    this.status = status
    this.code = body?.error?.code
    this.details = body?.error?.details
  }
}

async function send(method, path, body) {
  const isForm = body instanceof FormData
  let response
  try {
    response = await fetch(BASE + path, {
      method,
      credentials: 'same-origin',
      headers: {
        'x-client': 'admin',
        ...(accessToken && { authorization: `Bearer ${accessToken}` }),
        ...(body && !isForm && { 'content-type': 'application/json' }),
      },
      body: isForm ? body : body && JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0)
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data)
  return data
}

/** Several requests can find the token expired together. They all share one refresh. */
export function refresh() {
  refreshing ??= (async () => {
    accessToken = null
    accessToken = (await send('POST', '/auth/refresh', {})).accessToken
  })().finally(() => { refreshing = null })
  return refreshing
}

async function request(method, path, body) {
  if (refreshing) await refreshing.catch(() => {})
  try {
    return await send(method, path, body)
  } catch (error) {
    if (error.status !== 401) throw error
    try {
      await refresh()
    } catch (refreshError) {
      // A network problem is not a sign-out, so only end the session if the server refuses it.
      if (refreshError.status === 401) onSessionEnd()
      throw refreshError
    }
    return send(method, path, body)
  }
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
  put: (path, body = {}) => request('PUT', path, body),
  patch: (path, body = {}) => request('PATCH', path, body),
  del: (path) => request('DELETE', path),
  upload(file) {
    const form = new FormData()
    form.append('purpose', 'catalogue')
    form.append('file', file)
    return request('POST', '/media', form)
  },
}

export const requestOtp = (phone) => send('POST', '/auth/otp/request', { phone })
export async function verifyOtp(challengeId, code) {
  accessToken = (await send('POST', '/auth/otp/verify', { challengeId, code, deviceName: 'Admin panel' })).accessToken
}
export const clearToken = () => { accessToken = null }

/** Builds a query string without the empty values. */
export function query(values) {
  const params = new URLSearchParams(Object.entries(values).filter(([, v]) => v !== '' && v !== undefined && v !== null))
  return params.size ? `?${params}` : ''
}
