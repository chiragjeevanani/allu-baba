import { useNavigation } from '@react-navigation/native';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { Alert } from '../lib/alert';
import { api, query } from '../lib/api';

export const useGet = (path, options) =>
  useQuery({ queryKey: ['get', path], queryFn: () => api.get(path), ...options });

/** Loads a list one page at a time. Items that move between pages while scrolling are only shown once. */
export function usePaged(path, params = {}, options) {
  const result = useInfiniteQuery({
    queryKey: ['list', path, params],
    queryFn: ({ pageParam }) => api.get(path + query({ ...params, page: pageParam })),
    initialPageParam: 1,
    getNextPageParam: last => (last.hasMore ? last.page + 1 : undefined),
    ...options,
  });
  const items = useMemo(() => {
    const seen = new Map();
    for (const page of result.data?.pages ?? []) {
      for (const item of page.items) if (!seen.has(item.id)) seen.set(item.id, item);
    }
    return [...seen.values()];
  }, [result.data]);
  return { ...result, items };
}

/** The API's messages are in English, so common problems are also translated here. */
export function useErrorText() {
  const { t } = useApp();
  return useCallback(
    error => {
      if (error?.status === 0) return t('error.offline');
      const key = `error.${error?.code}`;
      const translated = t(key);
      return translated !== key ? translated : error?.message || t('error.generic');
    },
    [t],
  );
}

/** Runs a change, then refreshes the given paths. Errors are shown in an alert unless quiet is set. */
export function useAction(run, { refresh = [], onSuccess, quiet } = {}) {
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  return useMutation({
    mutationFn: run,
    onSuccess: async (data, variables) => {
      await onSuccess?.(data, variables);
      for (const path of refresh) {
        queryClient.invalidateQueries({
          predicate: q => typeof q.queryKey[1] === 'string' && q.queryKey[1].startsWith(path),
        });
      }
    },
    onError: error => {
      if (!quiet) Alert.alert(errorText(error));
    },
  });
}

/** Runs an action for members. Guests go to sign in first. New members finish onboarding automatically. */
export function useMemberOnly() {
  const { ready } = useApp();
  const navigation = useNavigation();
  return useCallback(
    action => {
      if (ready) action();
      else navigation.navigate('Login');
    },
    [ready, navigation],
  );
}

/**
 * Like useMemberOnly, for things the admin panel keeps for members with a plan (the setting named by `key`).
 * Members without a plan are offered the plans before they fill anything in.
 */
export function usePlanOnly(key) {
  const { ready, user, settings, t } = useApp();
  const navigation = useNavigation();
  const planNeeded = settings[key] === true && !user?.subscription;
  return useCallback(
    action => {
      if (!ready) navigation.navigate('Login');
      else if (planNeeded) {
        Alert.alert(t('reg.planOnly'), t('error.SUBSCRIPTION_REQUIRED'), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('membership.see'), onPress: () => navigation.navigate('Membership') },
        ]);
      } else action();
    },
    [ready, planNeeded, navigation, t],
  );
}

/** Updates one post everywhere it is loaded, so a like doesn't reload the whole feed. */
export function useUpdatePost() {
  const queryClient = useQueryClient();
  return useCallback(
    (id, change) => {
      const update = post => (post?.id === id ? { ...post, ...change(post) } : post);
      queryClient.setQueryData(['get', `/posts/${id}`], post => post && update(post));
      queryClient.setQueriesData({ queryKey: ['list'] }, data =>
        data && data.pages.some(page => page.items.some(item => item.id === id))
          ? { ...data, pages: data.pages.map(page => ({ ...page, items: page.items.map(update) })) }
          : data,
      );
    },
    [queryClient],
  );
}

export function useFormat() {
  const { language, t } = useApp();
  return useMemo(() => {
    const locale = { te: 'te-IN', hi: 'hi-IN' }[language] ?? 'en-IN';
    const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
    const rupeesPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      // Whole rupees have no decimals. Anything else always shows two, such as ₹399.20.
      money: paise => (paise % 100 ? rupeesPaise : rupees).format(paise / 100),
      // Dates without a time (YYYY-MM-DD) are read as local days, so they never shift by one.
      date: value =>
        value ? day.format(new Date(/^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00:00` : value)) : '',
      ago(value) {
        const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
        if (minutes < 1) return t('time.now');
        if (minutes < 60) return t('time.minutes', { n: minutes });
        if (minutes < 1440) return t('time.hours', { n: Math.floor(minutes / 60) });
        if (minutes < 10080) return t('time.days', { n: Math.floor(minutes / 1440) });
        return day.format(new Date(value));
      },
    };
  }, [language, t]);
}
