import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Share, StyleSheet, View } from 'react-native';
import PagedList from '../components/PagedList';
import { CountUp, Pressy } from '../components/motion';
import PaymentProgress from '../components/PaymentProgress';
import {
  Button,
  Choices,
  Empty,
  Field,
  Icon,
  MenuItem,
  Notice,
  Page,
  Row,
  Section,
  Status,
  Toggle,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useFormat, useGet, usePaged } from '../hooks';
import { Alert } from '../lib/alert';
import { api, uniqueKey } from '../lib/api';
import { openCheckout } from '../lib/checkout';
import { openLink } from '../lib/links';
import { colors } from '../theme';
import { CodeField, LanguageChoice, useCountdown } from './AuthScreens';
import { openPayment } from './FanOfTheDayScreens';

// ── Payments and membership ──

/** Only the server decides whether a payment worked, never the checkout page. */
export function PaymentScreen() {
  const { t, loadUser, user } = useApp();
  const { money } = useFormat();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const { id, url } = useRoute().params;
  const result = useGet(`/payments/${id}`, {
    staleTime: 0,
    refetchInterval: q =>
      !q.state.data || ['created', 'pending'].includes(q.state.data.status)
        ? 4000
        : false,
  });
  const { refetch } = result;
  const payment = result.data;
  const status = payment?.status;
  const opened = useRef(false);

  // Razorpay Checkout opens inside the app. Test payments without Razorpay use a web page instead.
  const pay = useCallback(() => {
    if (payment?.checkout) {
      openCheckout(payment.checkout, user).then(refetch, refetch);
    } else {
      const link = payment?.checkout_url ?? url;
      if (link) openLink(link, t('error.link'));
    }
  }, [payment, user, url, refetch, t]);
  useEffect(() => {
    if (opened.current || status !== 'pending') return;
    opened.current = true;
    pay();
  }, [status, pay]);
  useEffect(() => {
    const listener = AppState.addEventListener(
      'change',
      state => state === 'active' && refetch(),
    );
    return () => listener.remove();
  }, [refetch]);
  useEffect(() => {
    if (!status || ['created', 'pending'].includes(status)) return;
    for (const path of [
      '/subscriptions',
      '/fan-of-the-day',
      '/payments',
      '/profiles',
    ]) {
      queryClient.invalidateQueries({
        predicate: q =>
          q.queryKey[1] !== `/payments/${id}` &&
          String(q.queryKey[1]).startsWith(path),
      });
    }
    loadUser().catch(() => {});
  }, [status, id, queryClient, loadUser]);

  const waiting = ['created', 'pending'].includes(status);
  const canPay = Boolean(payment?.checkout || payment?.checkout_url);
  return (
    <Page result={result} style={s.paymentPage}>
      {payment && (
        <>
          {/* A ring turns while the payment is confirmed, then becomes a tick or a cross. */}
          <PaymentProgress status={status} label={t(`status.${status}`)} />
          <View style={s.paymentText}>
            <Txt kind="title" accessibilityRole="header" style={s.centered}>
              {money(payment.amount)}
            </Txt>
            <Status value={status} />
          </View>
          {payment.under_review ? (
            <Notice>{t('payments.review')}</Notice>
          ) : (
            <Txt style={s.centered}>
              {t(
                waiting
                  ? 'payments.waiting'
                  : status === 'paid'
                  ? 'payments.done'
                  : 'payments.notDone',
              )}
            </Txt>
          )}
          {waiting && canPay && (
            <Button
              kind="gold"
              icon={payment.checkout ? 'wallet' : 'external-link'}
              title={t(payment.checkout ? 'payments.pay' : 'payments.open')}
              onPress={pay}
            />
          )}
          {waiting && (
            <Button
              kind="secondary"
              icon="refresh-cw"
              title={t('payments.check')}
              busy={result.isRefetching}
              onPress={refetch}
            />
          )}
          <Button
            kind="secondary"
            title={t('common.close')}
            onPress={() => navigation.goBack()}
          />
        </>
      )}
    </Page>
  );
}

export function MembershipScreen() {
  const { t, pick, language } = useApp();
  const { money, date } = useFormat();
  const navigation = useNavigation();
  const plans = useGet('/subscriptions/plans');
  const mine = useGet('/subscriptions/me', { staleTime: 0 });
  // One key for each plan, so retrying after a network problem can't create a second order.
  const keys = useRef({});
  // A promo code from the admin panel, checked against each plan: { code, results: { planId: { price, validity_days } } }.
  const [code, setCode] = useState('');
  const [promo, setPromo] = useState(null);
  const applyPromo = useAction(
    async () => {
      const results = {};
      let firstError = null;
      for (const plan of plans.data?.items ?? []) {
        try {
          results[plan.id] = await api.post('/subscriptions/promo', { plan_id: plan.id, code: code.trim() });
        } catch (error) {
          firstError ??= error;
        }
      }
      if (!Object.keys(results).length) throw firstError;
      return { code: code.trim(), results };
    },
    { onSuccess: setPromo },
  );
  const buy = useAction(
    planId => {
      keys.current[planId] ??= uniqueKey();
      const promoCode = promo?.results[planId] ? promo.code : undefined;
      return api.post('/subscriptions', {
        plan_id: planId,
        idempotency_key: keys.current[planId],
        ...(promoCode && { promo_code: promoCode }),
      });
    },
    {
      refresh: ['/payments'],
      onSuccess: (result, planId) => {
        delete keys.current[planId];
        openPayment(navigation, result);
      },
    },
  );
  const tryBuying = planId =>
    buy.mutate(planId, {
      onError: error => {
        if (error.status >= 400) delete keys.current[planId];
      },
    });
  const current = mine.data?.current;
  const history = mine.data?.history ?? [];
  return (
    <Page result={plans}>
      {current && (
        <Notice>
          {t('membership.current', {
            plan: pick(current, 'name'),
            date: date(current.expires_at),
          })}
        </Notice>
      )}
      {plans.data && !plans.data.enabled && (
        <Notice>{t('membership.closed')}</Notice>
      )}
      {plans.data?.fotd_discount_percent > 0 && (
        <Notice>{t('membership.fotdDiscount', { n: plans.data.fotd_discount_percent })}</Notice>
      )}
      {plans.data?.enabled && (
        <View style={s.panel}>
          <Row style={s.promoRow}>
            <View style={s.flex}>
              <Field
                label={t('promo.label')}
                value={code}
                onChangeText={value => {
                  setCode(value.toUpperCase());
                  setPromo(null);
                }}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={30}
              />
            </View>
            <Button
              kind="secondary"
              title={t('promo.apply')}
              busy={applyPromo.isPending}
              disabled={code.trim().length < 3}
              onPress={() => applyPromo.mutate()}
              style={s.promoButton}
            />
          </Row>
          {promo && (
            <Notice>
              {t('promo.applied', { code: promo.code })}
              {Object.values(promo.results)[0]?.description ? ` · ${Object.values(promo.results)[0].description}` : ''}
            </Notice>
          )}
        </View>
      )}
      {plans.data?.items.map(plan => {
        const offer = promo?.results[plan.id];
        const benefits =
          language === 'te' && plan.benefits_te.length
            ? plan.benefits_te
            : plan.benefits;
        return (
          <View key={plan.id} style={s.panel}>
            <Txt kind="heading">{pick(plan, 'name')}</Txt>
            <Txt>
              {(offer ? offer.price : plan.your_price) < plan.price && (
                <Txt style={s.struck} color={colors.muted}>
                  {money(plan.price)}{' '}
                </Txt>
              )}
              {t('membership.price', {
                price: money(offer ? offer.price : plan.your_price ?? plan.price),
                days: offer ? offer.validity_days : plan.validity_days,
              })}
            </Txt>
            {benefits.map(benefit => (
              <Row key={benefit} style={s.top}>
                <Icon name="check" size={20} color={colors.good} />
                <Txt style={s.flex}>{benefit}</Txt>
              </Row>
            ))}
            {plan.terms ? (
              <Txt kind="small" color={colors.muted}>
                {plan.terms}
              </Txt>
            ) : null}
            {plans.data.enabled && (!current || current.key === plan.key) && (
              <Button
                kind="gold"
                title={t(current ? 'membership.renew' : 'membership.buy')}
                busy={buy.isPending && buy.variables === plan.id}
                disabled={buy.isPending}
                onPress={() => tryBuying(plan.id)}
              />
            )}
          </View>
        );
      })}
      <Txt color={colors.muted}>{t('membership.noAutoRenew')}</Txt>
      {history.length > 0 && (
        <Section title={t('membership.history')}>
          {history.map(item => (
            <View key={item.id}>
              <Txt>
                {pick(item, 'name')} · {date(item.starts_at)} –{' '}
                {date(item.expires_at)}
              </Txt>
              <Status value={item.status} />
            </View>
          ))}
        </Section>
      )}
      <Button
        kind="secondary"
        title={t('payments.title')}
        onPress={() => navigation.navigate('Payments')}
      />
    </Page>
  );
}

export function PaymentsScreen() {
  const { t } = useApp();
  const { money, date } = useFormat();
  const navigation = useNavigation();
  return (
    <PagedList
      result={usePaged('/payments')}
      empty={t('payments.empty')}
      renderItem={({ item }) => (
        <View style={s.panel}>
          <Row>
            <Txt kind="label" style={s.flex}>
              {t(`payments.${item.purpose}`)}
            </Txt>
            <Txt kind="label">{money(item.amount)}</Txt>
          </Row>
          <Txt color={colors.muted}>
            {item.purpose === 'fan_of_day' ? date(item.item) : item.item} ·{' '}
            {date(item.created_at)}
          </Txt>
          <Status value={item.status} />
          {item.under_review && (
            <Txt color={colors.wait}>{t('payments.review')}</Txt>
          )}
          {item.refund_status && (
            <Txt kind="small">
              {t('payments.refund', {
                status: t(`status.${item.refund_status}`),
              })}
            </Txt>
          )}
          {item.reference && (
            <Txt kind="small" color={colors.muted} selectable>
              {item.reference}
            </Txt>
          )}
          {item.can_pay && (
            <Button
              kind="gold"
              icon="wallet"
              title={t('payments.pay')}
              onPress={() => navigation.navigate('Payment', { id: item.id })}
            />
          )}
        </View>
      )}
    />
  );
}

// ── Points and referrals ──
export function PointsScreen() {
  const { t, pick, settings } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const points = useGet('/points', { staleTime: 0 });
  const referrals = useGet('/referrals');
  const keys = useRef({});
  const redeem = useAction(
    id => {
      keys.current[id] ??= uniqueKey();
      return api.post('/points/redemptions', {
        reward_id: id,
        idempotency_key: keys.current[id],
      });
    },
    {
      refresh: ['/points'],
      onSuccess: (_, id) => {
        delete keys.current[id];
        Alert.alert(t('points.requested'), t('points.requestedHint'));
      },
    },
  );
  const confirm = reward =>
    Alert.alert(pick(reward, 'name'), t('points.confirm', { n: reward.cost }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('points.redeem'), onPress: () => redeem.mutate(reward.id) },
    ]);
  const data = points.data;
  const code = referrals.data?.code;
  return (
    <Page result={points}>
      {data && (
        <>
          <View>
            <Txt color={colors.muted}>{t('points.balance')}</Txt>
            <Txt kind="title">
              <CountUp value={data.balance} />
            </Txt>
          </View>
          <Button
            kind="secondary"
            title={t('points.history')}
            onPress={() => navigation.navigate('PointsHistory')}
          />
          <Section title={t('points.earn')}>
            {data.rules.length === 0 && (
              <Txt color={colors.muted}>{t('points.noRules')}</Txt>
            )}
            {data.rules.map(rule => (
              <View key={rule.key}>
                <Txt>
                  {pick(rule, 'description')} · +{rule.points}
                </Txt>
                <Txt kind="small" color={colors.muted}>
                  {t('points.limit', { n: rule.daily_limit })}
                  {rule.expiry_days
                    ? ` ${t('points.expiry', { n: rule.expiry_days })}`
                    : ''}
                </Txt>
              </View>
            ))}
          </Section>
          {data.rewards.length > 0 && (
            <Section title={t('points.rewards')}>
              {data.rewards.map(reward => (
                <View key={reward.id} style={s.panel}>
                  <Txt kind="label">{pick(reward, 'name')}</Txt>
                  {reward.description ? (
                    <Txt color={colors.muted}>{reward.description}</Txt>
                  ) : null}
                  <Button
                    kind="secondary"
                    title={t('points.redeemFor', { n: reward.cost })}
                    disabled={redeem.isPending || data.balance < reward.cost}
                    onPress={() => confirm(reward)}
                  />
                </View>
              ))}
            </Section>
          )}
        </>
      )}
      {code && (
        <Section title={t('referral.title')}>
          <Txt>
            {t(
              `referral.how.${
                settings.referral_qualifying_event ?? 'onboarding'
              }`,
            )}
          </Txt>
          <Txt kind="title" selectable style={s.code}>
            {code}
          </Txt>
          <Button
            icon="share-2"
            title={t('referral.share')}
            onPress={() =>
              Share.share({ message: t('referral.message', { code }) }).catch(
                () => {},
              )
            }
          />
          <Txt color={colors.muted}>
            {t('referral.totals', referrals.data.totals)}
          </Txt>
          {referrals.data.items.map(item => (
            <Row key={item.id}>
              <Txt style={s.flex}>
                {item.name} · {date(item.created_at)}
              </Txt>
              <Status value={item.status} />
            </Row>
          ))}
        </Section>
      )}
    </Page>
  );
}

export function PointsHistoryScreen() {
  const { t } = useApp();
  const { date } = useFormat();
  return (
    <PagedList
      result={usePaged('/points/history')}
      empty={t('points.noHistory')}
      renderItem={({ item }) => (
        <View style={s.panel}>
          <Row style={s.top}>
            <Txt style={s.flex}>{item.reason}</Txt>
            <Txt kind="label" color={item.delta > 0 ? colors.good : colors.ink}>
              {item.delta > 0 ? `+${item.delta}` : item.delta}
            </Txt>
          </Row>
          <Txt kind="small" color={colors.muted}>
            {t(`points.${item.entry_type}`)} · {date(item.created_at)}
            {item.expires_at
              ? ` · ${t('points.expires', { date: date(item.expires_at) })}`
              : ''}
          </Txt>
        </View>
      )}
    />
  );
}

// ── Notifications ──
/** Returns the screen for a notification. The API still checks access to whatever it opens. */
export function notificationTarget(data = {}) {
  if (data.postId) return ['Post', { id: data.postId }];
  if (data.clubId) return ['Club', { id: data.clubId }];
  if (data.jobId) return ['Job', { id: data.jobId }];
  if (data.newsId) return ['NewsItem', { id: data.newsId }];
  if (data.type === 'follow_request') return ['FollowRequests'];
  if (data.userId) return ['Profile', { id: data.userId }];
  if (data.type === 'moderation' || data.type === 'appeal')
    return ['Decisions'];
  if (data.type?.startsWith('fotd')) return ['Bookings'];
  if (data.type?.startsWith('subscription')) return ['Membership'];
  if (data.type?.startsWith('payment') || data.type === 'refund')
    return ['Payments'];
  if (data.type === 'points' || data.type === 'referral') return ['Points'];
  return null;
}

export function NotificationsScreen() {
  const { t, ready } = useApp();
  const { ago } = useFormat();
  const navigation = useNavigation();
  const result = usePaged('/notifications', {}, { enabled: ready });
  const unread = result.data?.pages[0]?.unread ?? 0;
  const read = useAction(
    id => api.post('/notifications/read', id ? { id } : {}),
    { refresh: ['/notifications'], quiet: true },
  );
  if (!ready) {
    return (
      <Empty text={t('notifications.guest')}>
        <Button
          title={t('auth.signIn')}
          onPress={() => navigation.navigate('Login')}
        />
      </Empty>
    );
  }
  const open = item => {
    if (!item.read_at) read.mutate(item.id);
    const target = notificationTarget(item.data);
    if (target) navigation.navigate(...target);
  };
  return (
    <PagedList
      result={result}
      gap={false}
      empty={t('notifications.empty')}
      header={
        unread > 0 && (
          <View style={s.padded}>
            <Button
              kind="secondary"
              title={t('notifications.readAll')}
              busy={read.isPending}
              onPress={() => read.mutate(null)}
            />
          </View>
        )
      }
      renderItem={({ item }) => (
        <Pressy
          accessibilityRole="button"
          accessibilityLabel={`${
            item.read_at ? '' : `${t('notifications.unread')}. `
          }${item.title}. ${item.body}`}
          style={[s.notification, !item.read_at && s.unread]}
          onPress={() => open(item)}
        >
          <Txt kind="label">{item.title}</Txt>
          <Txt>{item.body}</Txt>
          <Txt kind="small" color={colors.muted}>
            {ago(item.created_at)}
          </Txt>
        </Pressy>
      )}
    />
  );
}

export function NotificationSettingsScreen() {
  const { t } = useApp();
  const result = useGet('/notifications/preferences');
  const save = useAction(
    ({ category, ...body }) =>
      api.put(`/notifications/preferences/${category}`, body),
    {
      refresh: ['/notifications/preferences'],
    },
  );
  return (
    <Page result={result}>
      {result.data?.items.map(p => {
        const change = values =>
          save.mutate({
            category: p.category,
            in_app: p.in_app,
            push: p.push,
            ...values,
          });
        const off = p.essential || save.isPending;
        return (
          <Section key={p.category} title={t(`notify.${p.category}`)}>
            {p.essential && (
              <Txt color={colors.muted}>{t('notify.essential')}</Txt>
            )}
            <Toggle
              label={t('notify.inApp')}
              value={p.in_app}
              disabled={off}
              onChange={value => change({ in_app: value })}
            />
            <Toggle
              label={t('notify.push')}
              value={p.push}
              disabled={off}
              onChange={value => change({ push: value })}
            />
          </Section>
        );
      })}
    </Page>
  );
}

// ── Settings, privacy and support ──
export function SettingsScreen() {
  const { t, status, ready, settings, signOut } = useApp();
  const navigation = useNavigation();
  const leave = useAction(everywhere => signOut(everywhere), {
    onSuccess: () => navigation.popToTop(),
  });
  const confirm = everywhere =>
    Alert.alert(
      t(everywhere ? 'settings.signOutAll' : 'settings.signOut'),
      undefined,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.signOut'),
          style: 'destructive',
          onPress: () => leave.mutate(everywhere),
        },
      ],
    );
  const item = (icon, title, screen, params) => (
    <MenuItem
      icon={icon}
      title={t(title)}
      onPress={() => navigation.navigate(screen, params)}
    />
  );
  return (
    <Page style={s.noPadding}>
      {!ready && (
        <View style={s.padded}>
          <LanguageChoice label={t('profile.language')} />
        </View>
      )}
      <View>
        {ready && item('user', 'profile.edit', 'EditProfile')}
        {ready && item('bell', 'notify.title', 'NotificationSettings')}
        {ready && item('lock', 'people.blocked', 'Blocked')}
        {ready && item('shield', 'settings.devices', 'Sessions')}
        {ready && item('flag', 'decisions.title', 'Decisions')}
        {item('newspaper', 'legal.terms', 'Legal', { slug: 'terms' })}
        {item('lock', 'legal.privacy', 'Legal', { slug: 'privacy' })}
        {item('megaphone', 'grievance.title', 'Grievance')}
      </View>
      {settings.support_contact ? (
        <Txt selectable style={s.padded}>
          {t('settings.contact', { contact: settings.support_contact })}
        </Txt>
      ) : null}
      {status === 'signed_in' && (
        <View>
          <MenuItem
            icon="log-out"
            title={t('settings.signOut')}
            onPress={() => confirm(false)}
          />
          <MenuItem
            icon="log-out"
            title={t('settings.signOutAll')}
            onPress={() => confirm(true)}
          />
          <MenuItem
            danger
            icon="trash-2"
            title={t('delete.title')}
            onPress={() => navigation.navigate('DeleteAccount')}
          />
        </View>
      )}
    </Page>
  );
}

export function SessionsScreen() {
  const { t } = useApp();
  const { ago } = useFormat();
  const result = useGet('/auth/sessions');
  const remove = useAction(id => api.del(`/auth/sessions/${id}`), {
    refresh: ['/auth/sessions'],
  });
  return (
    <Page result={result}>
      {result.data?.items.map(session => (
        <View key={session.id} style={s.panel}>
          <Txt kind="label">
            {session.device_name ?? t(`settings.${session.client}`)}
          </Txt>
          <Txt color={colors.muted}>
            {session.current
              ? t('settings.thisDevice')
              : ago(session.last_used_at)}
          </Txt>
          {!session.current && (
            <Button
              kind="secondary"
              title={t('settings.signOut')}
              disabled={remove.isPending}
              onPress={() => remove.mutate(session.id)}
            />
          )}
        </View>
      ))}
    </Page>
  );
}

export function DecisionsScreen() {
  const { t } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const result = usePaged('/reports/decisions');
  const canAppeal = result.data?.pages[0]?.appeals_enabled;
  return (
    <PagedList
      result={result}
      empty={t('decisions.empty')}
      renderItem={({ item }) => (
        <View style={s.panel}>
          <Txt kind="heading">{t(`decisions.${item.action}`)}</Txt>
          <Txt>{item.reason}</Txt>
          <Txt kind="small" color={colors.muted}>
            {date(item.created_at)}
          </Txt>
          {item.appeal_status ? (
            <View>
              <Status
                value={
                  item.appeal_status === 'open' ? 'pending' : item.appeal_status
                }
              />
              {item.decision_reason ? <Txt>{item.decision_reason}</Txt> : null}
            </View>
          ) : (
            canAppeal && (
              <Button
                kind="secondary"
                title={t('decisions.appeal')}
                onPress={() => navigation.navigate('Appeal', { id: item.id })}
              />
            )
          )}
        </View>
      )}
    />
  );
}

export function AppealScreen() {
  const { t } = useApp();
  const navigation = useNavigation();
  const { id } = useRoute().params;
  const [message, setMessage] = useState('');
  const send = useAction(
    () =>
      api.post(`/reports/decisions/${id}/appeal`, { message: message.trim() }),
    {
      refresh: ['/reports/decisions'],
      onSuccess: () => navigation.goBack(),
    },
  );
  return (
    <Page>
      <Field
        label={t('decisions.why')}
        value={message}
        onChangeText={setMessage}
        multiline
        maxLength={1000}
        hint={t('decisions.once')}
        autoFocus
      />
      <Button
        title={t('common.send')}
        busy={send.isPending}
        disabled={message.trim().length < 10}
        onPress={() => send.mutate()}
      />
    </Page>
  );
}

export function LegalScreen() {
  const { language } = useApp();
  const { slug } = useRoute().params;
  const result = useGet(`/app/legal/${slug}?language=${language}`);
  return (
    <Page result={result}>
      {result.data && (
        <>
          <Txt kind="title" accessibilityRole="header">
            {result.data.title}
          </Txt>
          <Txt selectable>{result.data.body}</Txt>
        </>
      )}
    </Page>
  );
}

export function GrievanceScreen() {
  const { t, user } = useApp();
  const navigation = useNavigation();
  const { params } = useRoute();
  const [form, setForm] = useState({
    type: params?.type ?? 'grievance',
    name: user?.display_name ?? '',
    contact: '',
    content_url: params?.url ?? '',
    description: '',
  });
  const set = key => value =>
    setForm(current => ({ ...current, [key]: value }));
  const send = useAction(() => api.post('/grievances', form), {
    onSuccess: () => {
      navigation.goBack();
      Alert.alert(t('grievance.sent'));
    },
  });
  const complete =
    form.name.trim().length >= 2 &&
    form.contact.trim().length >= 5 &&
    form.description.trim().length >= 20;
  return (
    <Page>
      <Choices
        label={t('grievance.type')}
        options={['grievance', 'takedown', 'impersonation', 'correction'].map(
          id => ({ id, name: t(`grievance.${id}`) }),
        )}
        value={form.type}
        onChange={set('type')}
      />
      <Field
        label={t('profile.name')}
        value={form.name}
        onChangeText={set('name')}
        maxLength={100}
      />
      <Field
        label={t('grievance.contact')}
        value={form.contact}
        onChangeText={set('contact')}
        maxLength={150}
        autoCapitalize="none"
      />
      <Field
        label={t('grievance.link')}
        value={form.content_url}
        onChangeText={set('content_url')}
        maxLength={500}
        autoCapitalize="none"
        hint={t('common.optional')}
      />
      <Field
        label={t('grievance.details')}
        value={form.description}
        onChangeText={set('description')}
        multiline
        maxLength={3000}
        hint={t('grievance.detailsHint')}
      />
      <Button
        title={t('common.send')}
        busy={send.isPending}
        disabled={!complete}
        onPress={() => send.mutate()}
      />
    </Page>
  );
}

export function DeleteAccountScreen() {
  const { t, user, loadUser } = useApp();
  const { date } = useFormat();
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [wait, setWait] = useCountdown();
  const send = useAction(() => api.post('/users/me/deletion/otp'), {
    onSuccess: result => {
      setChallenge(result);
      setCode('');
      setWait(result.resendIn);
    },
  });
  const request = useAction(
    () =>
      api.post('/users/me/deletion', {
        challengeId: challenge.challengeId,
        code,
        reason: reason.trim(),
      }),
    { onSuccess: loadUser },
  );
  const cancel = useAction(() => api.del('/users/me/deletion'), {
    onSuccess: () => {
      setChallenge(null);
      return loadUser();
    },
  });
  if (!user) return <Empty text={t('auth.guest')} />;
  if (user.deletion_requested_at) {
    return (
      <Page>
        <Notice>
          {t('delete.pending', { date: date(user.deletion_requested_at) })}
        </Notice>
        <Button
          kind="secondary"
          title={t('delete.cancel')}
          busy={cancel.isPending}
          onPress={() => cancel.mutate()}
        />
      </Page>
    );
  }
  return (
    <Page>
      <Txt>{t('delete.explain')}</Txt>
      <Txt>{t('delete.kept')}</Txt>
      <Field
        label={t('delete.reason')}
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={500}
        hint={t('common.optional')}
      />
      <Button
        kind="secondary"
        title={
          wait > 0 ? t('auth.resendIn', { n: wait }) : t('delete.sendCode')
        }
        busy={send.isPending}
        disabled={wait > 0}
        onPress={() => send.mutate()}
      />
      {challenge && (
        <>
          <CodeField value={code} onChange={setCode} />
          <Button
            kind="danger"
            title={t('delete.confirm')}
            busy={request.isPending}
            disabled={code.length !== 6}
            onPress={() => request.mutate()}
          />
        </>
      )}
    </Page>
  );
}

const s = StyleSheet.create({
  struck: { textDecorationLine: 'line-through' },
  flex: { flex: 1 },
  top: { alignItems: 'flex-start' },
  noPadding: { padding: 0 },
  padded: { padding: 16 },
  panel: {
    padding: 16,
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 10,
  },
  code: { letterSpacing: 3 },
  // The Payment screen sits in the middle of the screen.
  paymentPage: { flexGrow: 1, justifyContent: 'center', gap: 20 },
  paymentText: { alignItems: 'center', gap: 6 },
  centered: { textAlign: 'center' },
  notification: {
    padding: 16,
    gap: 2,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  unread: { backgroundColor: colors.accentSoft },
  promoRow: { alignItems: 'flex-end', gap: 8 },
  promoButton: { minHeight: 48 },
});
