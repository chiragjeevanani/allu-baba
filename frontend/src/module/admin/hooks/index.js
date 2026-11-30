import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { use } from 'react'
import { api } from '../api/client'
import { AuthContext, ToastContext } from '../context/contexts'

export const useAuth = () => use(AuthContext)
export const useToast = () => use(ToastContext)

export const useGet = (path, options) => useQuery({ queryKey: [path], queryFn: () => api.get(path), ...options })

/** Runs a change, then refreshes everything on screen, because one decision often affects several lists. */
export function useAction(run, success) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: run,
    onSuccess: (data) => {
      const message = typeof success === 'function' ? success(data) : success
      if (message) toast(message)
    },
    // Also after a failure, which often means someone else has just changed the same item.
    onSettled: () => { queryClient.invalidateQueries() },
  })
}
