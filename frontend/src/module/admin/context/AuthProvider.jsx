import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, clearToken, refresh, setSessionEndHandler } from '../api/client'
import { AuthContext } from './contexts'

export default function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  // status: loading | signed_out | signed_in | error
  const [state, setState] = useState({ status: 'loading', user: null })

  const clear = useCallback(() => {
    clearToken()
    queryClient.clear() // the next person to sign in must not see this person's data
    setState({ status: 'signed_out', user: null })
  }, [queryClient])

  const loadUser = useCallback(async () => {
    const user = await api.get('/users/me')
    setState({ status: 'signed_in', user })
  }, [])

  const restore = useCallback(async () => {
    try {
      await refresh()
      await loadUser()
    } catch (error) {
      if (error.status === 401 || error.status === 403) clear()
      else setState({ status: 'error', user: null })
    }
  }, [clear, loadUser])

  useEffect(() => {
    setSessionEndHandler(clear)
    // restore() only sets state after the server replies, so this does not cause an extra render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    restore()
  }, [clear, restore])

  const value = useMemo(() => ({
    ...state,
    can: (permission) => Boolean(state.user?.permissions.some((p) => p === '*' || p === permission)),
    loadUser,
    retry: () => { setState({ status: 'loading', user: null }); restore() },
    async signOut() {
      await api.post('/auth/logout')
      clear()
    },
  }), [state, loadUser, restore, clear])

  return <AuthContext value={value}>{children}</AuthContext>
}
