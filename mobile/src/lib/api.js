import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import { API_URL } from '../config';

const BASE = `${API_URL}/api/v1`;
const KEYCHAIN = { service: 'com.allubaba.app.session' };
const TIMEOUT = 20000;

// The access token is only kept in memory. The refresh token is encrypted with a key in the Android Keystore.
let accessToken = null;
let refreshing = null;
let onSessionEnd = () => {};

export const setSessionEndHandler = handler => {
  onSessionEnd = handler;
};

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? '');
    this.status = status; // 0 means the server could not be reached
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

/** A key that is unique enough for one user's retries. Not for secrets. */
export const uniqueKey = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;

/** Identifies this install for the referral checks. It contains nothing about the phone or its owner. */
async function getDeviceId() {
  let id = await AsyncStorage.getItem('device_id');
  if (!id) {
    id = uniqueKey();
    await AsyncStorage.setItem('device_id', id);
  }
  return id;
}

async function send(method, path, body, timeout = TIMEOUT) {
  const isForm = body instanceof FormData;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  let data = null;
  try {
    response = await fetch(BASE + path, {
      method,
      signal: controller.signal,
      headers: {
        'x-client': 'android',
        ...(accessToken && { authorization: `Bearer ${accessToken}` }),
        ...(body && !isForm && { 'content-type': 'application/json' }),
      },
      body: isForm ? body : body && JSON.stringify(body),
    });
    if (response.status !== 204) data = await response.json();
  } catch (error) {
    // No response at all. A response that isn't JSON, such as a proxy error page, keeps its status below.
    if (!response || response.ok) throw new ApiError(0);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

async function saveTokens(tokens) {
  if (tokens.refreshToken) {
    await Keychain.setGenericPassword('session', tokens.refreshToken, KEYCHAIN);
  }
  accessToken = tokens.accessToken;
}

export async function clearSession() {
  accessToken = null;
  await Keychain.resetGenericPassword(KEYCHAIN);
}

/** Several requests can find the token expired together. They all share one refresh. */
function refresh() {
  refreshing ??= (async () => {
    const saved = await Keychain.getGenericPassword(KEYCHAIN);
    if (!saved) throw new ApiError(401);
    accessToken = null;
    await saveTokens(await send('POST', '/auth/refresh', { refreshToken: saved.password }));
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Returns true if there was a saved session to restore. */
export async function restoreSession() {
  if (!(await Keychain.getGenericPassword(KEYCHAIN))) return false;
  await refresh();
  return true;
}

async function request(method, path, body, timeout) {
  if (refreshing) await refreshing.catch(() => {});
  const usedToken = accessToken;
  try {
    return await send(method, path, body, timeout);
  } catch (error) {
    if (error.code === 'ACCOUNT_SUSPENDED') onSessionEnd(error);
    if (error.status !== 401 || !usedToken) throw error;
    try {
      // Another request may have refreshed the token while this one was waiting.
      if (accessToken === usedToken) await refresh();
    } catch (refreshError) {
      // Losing signal is not a sign-out, so only end the session if the server refuses it.
      if (refreshError.status === 401) onSessionEnd(refreshError);
      throw refreshError;
    }
    return send(method, path, body, timeout);
  }
}

export const api = {
  get: path => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
  put: (path, body = {}) => request('PUT', path, body),
  patch: (path, body = {}) => request('PATCH', path, body),
  del: path => request('DELETE', path),
  upload(asset, purpose) {
    const form = new FormData();
    form.append('purpose', purpose);
    form.append('file', { uri: asset.uri, type: asset.type, name: asset.fileName ?? 'upload' });
    return request('POST', '/media', form, 180000);
  },
};

export async function verifyOtp(challengeId, code) {
  const tokens = await send('POST', '/auth/otp/verify', {
    challengeId,
    code,
    deviceId: await getDeviceId(),
    deviceName: 'Android app',
  });
  await saveTokens(tokens);
}

/** Builds a query string without the empty values. React Native's URLSearchParams is incomplete. */
export function query(values) {
  const parts = Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}
