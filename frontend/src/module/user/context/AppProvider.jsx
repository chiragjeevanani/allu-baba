import { Alert } from '@app/lib/alert'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, clearSession, restoreSession, setSessionEndHandler, storage } from '../api/client'
import { AppContext, translate } from './appContext'

/** Holds the signed-in user, the language and the public settings. */
export default function AppProvider({ children }) {
  const queryClient = useQueryClient()
  // status: loading | guest | signed_in | error
  const [state, setState] = useState({ status: 'loading', user: null })
  const [language, setLanguageState] = useState(() => storage.get('language') ?? 'en') // English first, as the client asked
  const bootstrap = useQuery({ queryKey: ['bootstrap'], queryFn: () => api.get('/app/bootstrap'), staleTime: 5 * 60_000 }).data

  const t = useCallback((key, values) => translate(language, bootstrap?.strings, key, values), [language, bootstrap])

  const setLanguage = useCallback((next) => {
    setLanguageState(next)
    storage.set('language', next)
  }, [])

  useEffect(() => { document.documentElement.lang = language }, [language])

  const becomeGuest = useCallback(async () => {
    clearSession()
    setState({ status: 'guest', user: null })
    // Clears everything loaded for this person, then reloads what is on screen as a guest.
    queryClient.removeQueries({ type: 'inactive' })
    await queryClient.resetQueries()
  }, [queryClient])

  const loadUser = useCallback(async () => {
    const user = await api.get('/users/me')
    setState({ status: 'signed_in', user })
    if (user.onboarded_at) setLanguage(user.preferred_language)
    return user
  }, [setLanguage])

  const start = useCallback(async () => {
    try {
      if (await restoreSession()) await loadUser()
      else setState({ status: 'guest', user: null })
    } catch (error) {
      if (error.status === 401 || error.status === 403) await becomeGuest()
      else setState({ status: 'error', user: null })
    }
  }, [becomeGuest, loadUser])

  useEffect(() => {
    // Restoring the session is a one-time sync with the server when the website opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    start()
  }, [start])

  useEffect(() => {
    setSessionEndHandler((error) => {
      becomeGuest()
      Alert.alert(t(error.code === 'ACCOUNT_SUSPENDED' ? 'auth.suspended' : 'auth.ended'))
    })
  }, [becomeGuest, t])

  const value = useMemo(() => ({
    ...state,
    ready: Boolean(state.user?.onboarded_at),
    language,
    setLanguage,
    t,
    settings: bootstrap?.settings ?? {},
    languages: bootstrap?.languages ?? [{ code: 'en', native_name: 'English' }, { code: 'te', native_name: 'తెలుగు' }, { code: 'hi', native_name: 'हिन्दी' }],
    banners: bootstrap?.banners ?? [],
    /** Picks the Telugu value of a field when there is one, such as title or title_te. */
    pick: (item, field) => (language !== 'en' && item?.[`${field}_${language}`]) || item?.[field] || '',
    loadUser,
    setUser(user) {
      setState({ status: 'signed_in', user })
      setLanguage(user.preferred_language)
    },
    async signedIn() {
      await loadUser()
      await queryClient.resetQueries()
    },
    retry() {
      setState({ status: 'loading', user: null })
      start()
    },
    async signOut(everywhere) {
      await api.post(everywhere ? '/auth/logout-all' : '/auth/logout')
      await becomeGuest()
    },
  }), [state, language, setLanguage, t, bootstrap, loadUser, queryClient, start, becomeGuest])

  return <AppContext value={value}>{children}</AppContext>
}
