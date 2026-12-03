import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import PagedList from '../components/PagedList';
import { Wiggle } from '../components/motion';
import {
  Avatar,
  Button,
  Field,
  Icon,
  Notice,
  Page,
  Row,
  Section,
  Status,
  Ticket,
  Toggle,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import {
  useAction,
  useFormat,
  useGet,
  useMemberOnly,
  usePaged,
} from '../hooks';
import { Alert } from '../lib/alert';
import { api, uniqueKey } from '../lib/api';
import { openLink } from '../lib/links';
import { colors } from '../theme';

/** inPage: the page already has side padding, so the banner needs none of its own. */
export function FanOfTheDayBanner({ inPage }) {
  const { t } = useApp();
  const navigation = useNavigation();
  const fans = useGet('/fan-of-the-day').data?.items ?? [];
  // The showpiece of the day: a poster-red ticket stub.
  return fans.map(fan => (
    <Ticket
      key={fan.id}
      tone="red"
      label={`${t('discover.FanOfTheDay')}: ${fan.display_name}`}
      style={[s.banner, inPage && s.bannerInPage]}
      stub={
        <Wiggle>
          <Icon name="trophy" color={colors.onRed} size={32} />
        </Wiggle>
      }
      onPress={() => navigation.navigate('Profile', { id: fan.user_id })}
    >
      <Row style={s.fan}>
        <View style={s.ring}>
          <Avatar person={fan} size={68} />
        </View>
        <View style={s.flex}>
          <Txt kind="small" color={colors.onRed} style={s.bold}>
            {t('discover.FanOfTheDay')}
          </Txt>
          <Txt kind="title" color={colors.onRed} numberOfLines={2}>
            {fan.display_name}
          </Txt>
        </View>
      </Row>
      {fan.message || fan.city ? (
        <Txt color={colors.onRed} numberOfLines={2} style={s.quote}>
          {fan.message || fan.city}
        </Txt>
      ) : null}
      {fan.instagram_url ? (
        <Txt
          kind="label"
          color={colors.onRed}
          accessibilityRole="link"
          onPress={() => openLink(fan.instagram_url, t('error.link'))}
          style={s.quote}
        >
          📷 {t('fotd.instagram')}
        </Txt>
      ) : null}
    </Ticket>
  ));
}

/** After checkout starts, the Payment screen waits for the server to confirm it. */
export const openPayment = (navigation, result) =>
  navigation.replace('Payment', {
    id: result.payment_id,
    url: result.checkout_url,
  });

export function FanOfTheDayScreen() {
  const { t, language, ready } = useApp();
  const { date, money } = useFormat();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const result = useGet('/fan-of-the-day/slots', { staleTime: 0 });
  const data = result.data;
  return (
    <Page result={result}>
      <FanOfTheDayBanner inPage />
      {data && (
        <>
          <Section title={t('fotd.rules')}>
            <Txt>{data.rules[language] ?? data.rules.en}</Txt>
            <Txt color={colors.muted}>
              {t('fotd.cutoff', { n: data.cancel_cutoff_hours })}
            </Txt>
          </Section>
          {ready && (
            <Button
              kind="secondary"
              title={t('fotd.mine')}
              onPress={() => navigation.navigate('Bookings')}
            />
          )}
          {!data.enabled ? (
            <Notice>{t('fotd.closed')}</Notice>
          ) : (
            <Section title={t('fotd.choose')}>
              {data.discount_percent > 0 && (
                <Notice>
                  {t('fotd.discount', { n: data.discount_percent })}
                </Notice>
              )}
              {data.items.length === 0 && (
                <Txt color={colors.muted}>{t('fotd.none')}</Txt>
              )}
              {data.items.map(slot => {
                const price = !slot.available
                  ? t('fotd.taken')
                  : slot.your_price === 0
                  ? t('fotd.free')
                  : money(slot.your_price);
                return (
                  <Ticket
                    key={slot.id}
                    tone="surface"
                    label={`${date(slot.slot_date)}, ${price}`}
                    style={!slot.available && s.off}
                    stub={
                      <Txt
                        kind="label"
                        color={slot.available ? colors.accent : colors.muted}
                        style={s.price}
                      >
                        {price}
                      </Txt>
                    }
                    onPress={
                      slot.available
                        ? () =>
                            memberOnly(() =>
                              navigation.navigate('BookSlot', { slot }),
                            )
                        : undefined
                    }
                  >
                    <Txt kind="heading">{date(slot.slot_date)}</Txt>
                    <Txt kind="small" color={colors.muted}>
                      {slot.label}
                    </Txt>
                  </Ticket>
                );
              })}
            </Section>
          )}
        </>
      )}
    </Page>
  );
}

export function BookSlotScreen() {
  const { t } = useApp();
  const { date, money } = useFormat();
  const navigation = useNavigation();
  const { slot } = useRoute().params;
  const [message, setMessage] = useState('');
  const [accepted, setAccepted] = useState(false);
  // The same key is sent on every try, so tapping again after a network problem can't book twice.
  const key = useRef(uniqueKey());
  const book = useAction(
    () =>
      api.post('/fan-of-the-day/bookings', {
        slot_id: slot.id,
        message: message.trim(),
        accept_rules: accepted,
        idempotency_key: key.current,
      }),
    {
      refresh: ['/fan-of-the-day', '/payments'],
      onSuccess: result => {
        if (result.checkout_url) openPayment(navigation, result);
        else navigation.replace('Bookings');
      },
    },
  );
  const tryBooking = () =>
    book.mutate(undefined, {
      onError: error => {
        // The server answered, so this attempt is over and the next one needs a new key.
        if (error.status >= 400) key.current = uniqueKey();
      },
    });
  return (
    <Page>
      <Txt kind="title" accessibilityRole="header">
        {date(slot.slot_date)}
      </Txt>
      <Txt color={colors.muted}>{slot.label}</Txt>
      <Txt kind="heading">
        {slot.your_price === 0 ? t('fotd.free') : money(slot.your_price)}
      </Txt>
      <Field
        label={t('fotd.message')}
        value={message}
        onChangeText={setMessage}
        multiline
        maxLength={200}
        hint={t('common.optional')}
      />
      <Toggle
        label={t('fotd.accept')}
        value={accepted}
        onChange={setAccepted}
      />
      {slot.your_price > 0 && <Txt color={colors.muted}>{t('fotd.hold')}</Txt>}
      <Button
        kind="gold"
        title={t(slot.your_price === 0 ? 'fotd.book' : 'fotd.pay')}
        busy={book.isPending}
        disabled={!accepted}
        onPress={tryBooking}
      />
    </Page>
  );
}

export function BookingsScreen() {
  const { t } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const cancel = useAction(
    id => api.post(`/fan-of-the-day/bookings/${id}/cancel`),
    { refresh: ['/fan-of-the-day', '/payments'] },
  );
  const confirm = id =>
    Alert.alert(t('fotd.cancel'), t('fotd.cancelHint'), [
      { text: t('common.close'), style: 'cancel' },
      {
        text: t('fotd.cancel'),
        style: 'destructive',
        onPress: () => cancel.mutate(id),
      },
    ]);
  return (
    <PagedList
      result={usePaged('/fan-of-the-day/bookings')}
      empty={t('fotd.noBookings')}
      renderItem={({ item }) => (
        <View style={s.booking}>
          <Txt kind="heading">{date(item.slot_date)}</Txt>
          <Txt color={colors.muted}>{item.label}</Txt>
          <Status value={item.status} />
          {item.status_reason ? (
            <Txt kind="small">{item.status_reason}</Txt>
          ) : null}
          {item.refund_status && (
            <Txt kind="small" color={colors.muted}>
              {t('payments.refund', {
                status: t(`status.${item.refund_status}`),
              })}
            </Txt>
          )}
          {item.checkout_url && (
            <Button
              kind="gold"
              title={t('fotd.pay')}
              onPress={() =>
                navigation.navigate('Payment', {
                  id: item.payment_id,
                  url: item.checkout_url,
                })
              }
            />
          )}
          {['held', 'confirmed'].includes(item.status) && (
            <Button
              kind="secondary"
              title={t('fotd.cancel')}
              disabled={cancel.isPending}
              onPress={() => confirm(item.id)}
            />
          )}
        </View>
      )}
    />
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '700' },
  bannerInPage: { marginHorizontal: 0 },
  banner: { marginHorizontal: 16, marginVertical: 8, minHeight: 150 },
  fan: { gap: 14 },
  ring: { padding: 3, borderRadius: 40, backgroundColor: colors.onRed },
  quote: { marginTop: 10, fontStyle: 'italic' },
  price: { textAlign: 'center', fontSize: 14 },
  off: { opacity: 0.6 },
  booking: { padding: 16, gap: 8, backgroundColor: colors.surface },
});
