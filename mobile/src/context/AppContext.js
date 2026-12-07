import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { createContext, use, useCallback, useEffect, useMemo, useState } from 'react';
import { hindi } from '../i18n/hindi';
import { strings } from '../i18n/strings';
import { Alert } from '../lib/alert';
import { api, clearSession, restoreSession, setSessionEndHandler } from '../lib/api';
import { registerForPush } from '../lib/push';

const AppContext = createContext(null);
export const useApp = () => use(AppContext);

export function translate(language, overrides, key, values) {
  const entry = strings[key];
  const own = language === 'te' ? entry?.[1] : language === 'hi' ? hindi[key] : entry?.[0];
  const text = overrides?.[language]?.[key] ?? own ?? entry?.[0] ?? key;
  return values ? text.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '') : text;
}

/** Holds the signed-in user, the language and the public settings. */
export function AppProvider({ children }) {
  const queryClient = useQueryClient();
  // status: loading | guest | signed_in | error
  const [state, setState] = useState({ status: 'loading', user: null });
  const [language, setLanguageState] = useState('en');
  const bootstrap = useQuery({
    queryKey: ['bootstrap'],
    queryFn: () => api.get('/app/bootstrap'),
    staleTime: 5 * 60000,
  }).data;

  const t = useCallback(
    (key, values) => translate(language, bootstrap?.strings, key, values),
    [language, bootstrap],
  );

  const setLanguage = useCallback(next => {
    setLanguageState(next);
    AsyncStorage.setItem('language', next).catch(() => {});
  }, []);

  const becomeGuest = useCallback(async () => {
    await clearSession();
    setState({ status: 'guest', user: null });
    // Clears everything loaded for this person, then reloads what is on screen as a guest.
    queryClient.removeQueries({ type: 'inactive' });
    await queryClient.resetQueries();
  }, [queryClient]);

  const loadUser = useCallback(async () => {
    const user = await api.get('/users/me');
    setState({ status: 'signed_in', user });
    if (user.onboarded_at) setLanguage(user.preferred_language);
    return user;
  }, [setLanguage]);

  const start = useCallback(async () => {
    try {
      const saved = await AsyncStorage.getItem('language');
      if (saved) setLanguageState(saved);
      if (await restoreSession()) await loadUser();
      else setState({ status: 'guest', user: null });
    } catch (error) {
      if (error.status === 401 || error.status === 403) await becomeGuest();
      else setState({ status: 'error', user: null });
    }
  }, [becomeGuest, loadUser]);

  useEffect(() => {
    start();
  }, [start]);

  useEffect(() => {
    setSessionEndHandler(error => {
      becomeGuest();
      Alert.alert(t(error.code === 'ACCOUNT_SUSPENDED' ? 'auth.suspended' : 'auth.ended'));
    });
  }, [becomeGuest, t]);

  const ready = Boolean(state.user?.onboarded_at);
  useEffect(() => (ready ? registerForPush() : undefined), [ready]);

  const value = useMemo(
    () => ({
      ...state,
      ready,
      language,
      setLanguage,
      t,
      settings: bootstrap?.settings ?? {},
      languages: bootstrap?.languages ?? [
        { code: 'en', native_name: 'English' },
        { code: 'te', native_name: 'తెలుగు' },
        { code: 'hi', native_name: 'हिन्दी' },
      ],
      banners: bootstrap?.banners ?? [],
      /** Picks the value in the member's language when there is one, such as title_te or name_hi, or else the English one. */
      pick: (item, field) =>
        (language !== 'en' && item?.[`${field}_${language}`]) || item?.[field] || '',
      loadUser,
      setUser: user => {
        setState({ status: 'signed_in', user });
        setLanguage(user.preferred_language);
      },
      async signedIn() {
        await loadUser();
        await queryClient.resetQueries();
      },
      retry() {
        setState({ status: 'loading', user: null });
        start();
      },
      async signOut(everywhere) {
        await api.post(everywhere ? '/auth/logout-all' : '/auth/logout');
        await becomeGuest();
      },
    }),
    [state, ready, language, setLanguage, t, bootstrap, loadUser, queryClient, start, becomeGuest],
  );

  return <AppContext value={value}>{children}</AppContext>;
}
