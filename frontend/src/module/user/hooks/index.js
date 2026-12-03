import { Alert } from '@app/lib/alert'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, query } from '../api/client'
import { useApp } from '../context/appContext'

export const useGet = (path, options) => useQuery({ queryKey: ['get', path], queryFn: () => api.get(path), ...options })

/** Loads a list one page at a time. Items that move between pages while scrolling are only shown once. */
export function usePaged(path, params = {}, options) {
  const result = useInfiniteQuery({
    queryKey: ['list', path, params],
    queryFn: ({ pageParam }) => api.get(path + query({ ...params, page: pageParam })),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    ...options,
  })
  const items = useMemo(() => {
    const seen = new Map()
    for (const page of result.data?.pages ?? []) {
      for (const item of page.items) if (!seen.has(item.id)) seen.set(item.id, item)
    }
    return [...seen.values()]
  }, [result.data])
  return { ...result, items }
}

/** The API's messages are in English, so common problems are also translated here. */
export function useErrorText() {
  const { t } = useApp()
  return useCallback((error) => {
    if (error?.status === 0) return t('error.offline')
    const key = `error.${error?.code}`
    const translated = t(key)
    return translated !== key ? translated : error?.message || t('error.generic')
  }, [t])
}

/** Runs a change, then refreshes the given paths. Errors are shown in a pop-up unless quiet is set. */
export function useAction(run, { refresh = [], onSuccess, quiet } = {}) {
  const queryClient = useQueryClient()
  const errorText = useErrorText()
  return useMutation({
    mutationFn: run,
    onSuccess: async (data, variables) => {
      await onSuccess?.(data, variables)
      for (const path of refresh) {
        queryClient.invalidateQueries({ predicate: (q) => typeof q.queryKey[1] === 'string' && q.queryKey[1].startsWith(path) })
      }
    },
    onError: (error) => { if (!quiet) Alert.alert(errorText(error)) },
  })
}

/** Goes back like the app's back arrow, or home if this is the first page opened. */
export function useGoBack() {
  const navigate = useNavigate()
  return useCallback(() => {
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate('/', { replace: true })
  }, [navigate])
}

/** Runs an action for members. Guests sign in first, then return to this page. */
export function useMemberOnly() {
  const { ready } = useApp()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  return useCallback((action) => {
    if (ready) action()
    else navigate(`/login${query({ next: pathname + search })}`)
  }, [ready, navigate, pathname, search])
}

/**
 * Like useMemberOnly, for things the admin panel keeps for members with a plan (the setting named by `key`).
 * Members without a plan are offered the plans before they fill anything in. Matches usePlanOnly in the app.
 */
export function usePlanOnly(key) {
  const { user, settings, t } = useApp()
  const memberOnly = useMemberOnly()
  const navigate = useNavigate()
  const planNeeded = settings[key] === true && !user?.subscription
  return useCallback((action) => memberOnly(() => {
    if (!planNeeded) return action()
    Alert.alert(t('reg.planOnly'), t('error.SUBSCRIPTION_REQUIRED'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('membership.see'), onPress: () => navigate('/membership') },
    ])
  }), [memberOnly, planNeeded, navigate, t])
}

/** Updates one post everywhere it is loaded, so a like doesn't reload the whole feed. */
export function useUpdatePost() {
  const queryClient = useQueryClient()
  return useCallback((id, change) => {
    const update = (post) => (post?.id === id ? { ...post, ...change(post) } : post)
    queryClient.setQueryData(['get', `/posts/${id}`], (post) => post && update(post))
    queryClient.setQueriesData({ queryKey: ['list'] }, (data) =>
      data && data.pages.some((page) => page.items.some((item) => item.id === id))
        ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map(update) })) }
        : data)
  }, [queryClient])
}

/** Returns the value once typing has paused, so each letter doesn't send a request. */
export function useDelayed(value, ms = 400) {
  const [delayed, setDelayed] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return delayed
}

/** Counts down to zero, for the wait before another code can be sent. */
export function useCountdown() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (seconds <= 0) return undefined
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => clearTimeout(timer)
  }, [seconds])
  return [seconds, setSeconds]
}

export function useFormat() {
  const { language, t } = useApp()
  return useMemo(() => {
    const day = new Intl.DateTimeFormat({ te: 'te-IN', hi: 'hi-IN' }[language] ?? 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
    const rupeesPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return {
      // Whole rupees have no decimals. Anything else always shows two, such as ₹399.20.
      money: (paise) => (paise % 100 ? rupeesPaise : rupees).format(paise / 100),
      // Dates without a time (YYYY-MM-DD) are read as local days, so they never shift by one.
      date: (value) => (value ? day.format(new Date(/^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00:00` : value)) : ''),
      ago(value) {
        const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60_000)
        if (minutes < 1) return t('time.now')
        if (minutes < 60) return t('time.minutes', { n: minutes })
        if (minutes < 1440) return t('time.hours', { n: Math.floor(minutes / 60) })
        if (minutes < 10_080) return t('time.days', { n: Math.floor(minutes / 1440) })
        return day.format(new Date(value))
      },
    }
  }, [language, t])
}

const named = (pick, field) => (item) => ({ id: item.id, name: pick(item, field) })

export function useFavouriteOptions() {
  const { pick } = useApp()
  const celebrities = useGet('/celebrities?limit=50').data?.items ?? []
  const movies = useGet('/movies?limit=50').data?.items ?? []
  const genres = useGet('/genres').data?.items ?? []
  return { celebrities: celebrities.map(named(pick, 'name')), movies: movies.map(named(pick, 'title')), genres: genres.map(named(pick, 'name')) }
}

export const useLanguages = () =>
  (useGet('/languages', { staleTime: 600_000 }).data?.items ?? []).map((l) => ({ id: l.code, name: l.native_name }))

export function useJobCategories() {
  const { pick } = useApp()
  return (useGet('/jobs/categories').data?.items ?? []).map(named(pick, 'name'))
}
