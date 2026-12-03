import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import PagedList from '../components/PagedList';
import {
  Button,
  Choices,
  Field,
  Notice,
  Page,
  Section,
  Status,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import {
  useAction,
  useFormat,
  useGet,
  useMemberOnly,
  usePlanOnly,
  usePaged,
} from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { colors } from '../theme';
import { openLink } from '../lib/links';
import { useDelayed } from './FeedScreens';

function useCategories() {
  const { pick } = useApp();
  return (useGet('/jobs/categories').data?.items ?? []).map(c => ({
    id: c.id,
    name: pick(c, 'name'),
  }));
}

function JobRow({ job, mine }) {
  const { t, pick } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  return (
    <Pressable
      accessibilityRole="button"
      style={s.job}
      onPress={() => navigation.navigate('Job', { id: job.id })}
    >
      <Txt kind="heading">{job.title}</Txt>
      <Txt>{job.organisation}</Txt>
      <Txt kind="small" color={colors.muted}>
        {pick(job, 'category')} · {job.location}
      </Txt>
      <Txt kind="small" color={colors.muted}>
        {t('jobs.applyBy', { date: date(job.deadline) })}
      </Txt>
      {mine && <Status value={job.status} />}
      {mine && job.review_reason ? (
        <Txt kind="small">{job.review_reason}</Txt>
      ) : null}
    </Pressable>
  );
}

export function JobsScreen() {
  const { t, settings } = useApp();
  const navigation = useNavigation();
  const planOnly = usePlanOnly('job_posting_requires_subscription');
  const categories = useCategories();
  const [text, setText] = useState('');
  const [place, setPlace] = useState('');
  const [category, setCategory] = useState('');
  return (
    <PagedList
      result={usePaged('/jobs', {
        q: useDelayed(text.trim()),
        location: useDelayed(place.trim()),
        category_id: category,
      })}
      empty={t('jobs.empty')}
      renderItem={({ item }) => <JobRow job={item} />}
      header={
        <View>
          <View style={s.tools}>
            <Field
              placeholder={t('jobs.search')}
              value={text}
              onChangeText={setText}
              maxLength={80}
            />
            <Field
              placeholder={t('jobs.location')}
              value={place}
              onChangeText={setPlace}
              maxLength={80}
            />
            {settings.job_submissions_enabled && (
              <Button
                kind="secondary"
                icon="plus"
                title={t('jobs.submit')}
                onPress={() => planOnly(() => navigation.navigate('JobForm'))}
              />
            )}
          </View>
          <Choices
            scroll
            optional
            options={categories}
            value={category}
            onChange={setCategory}
          />
        </View>
      }
    />
  );
}

/** Jobs the member tapped Apply on. */
export function AppliedJobsScreen() {
  const { t } = useApp();
  return (
    <PagedList
      result={usePaged('/jobs/applied')}
      empty={t('applied.empty')}
      renderItem={({ item }) => <JobRow job={item} />}
    />
  );
}

export function MyJobsScreen() {
  const { t } = useApp();
  return (
    <PagedList
      result={usePaged('/jobs/mine')}
      empty={t('jobs.noneMine')}
      renderItem={({ item }) => <JobRow job={item} mine />}
    />
  );
}

const Detail = ({ label, value }) =>
  value ? (
    <View>
      <Txt kind="label">{label}</Txt>
      <Txt>{value}</Txt>
    </View>
  ) : null;

export function JobScreen() {
  const { t, pick, ready } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const { id } = useRoute().params;
  const result = useGet(`/jobs/${id}`);
  const job = result.data;
  const close = useAction(() => api.post(`/jobs/${id}/close`), {
    refresh: ['/jobs'],
  });
  const confirmClose = () =>
    Alert.alert(t('jobs.close'), t('jobs.closeHint'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('jobs.close'),
        style: 'destructive',
        onPress: () => close.mutate(),
      },
    ]);
  const applyUrl =
    job?.apply_value &&
    {
      email: `mailto:${job.apply_value}`,
      phone: `tel:${job.apply_value.replace(/[\s-]/g, '')}`,
      url: job.apply_value,
    }[job.apply_method];
  return (
    <Page result={result}>
      {job && (
        <>
          <Txt kind="title" accessibilityRole="header">
            {job.title}
          </Txt>
          <Txt color={colors.muted}>
            {job.organisation} · {job.location}
          </Txt>
          {job.is_mine && <Status value={job.status} />}
          {job.is_mine && job.review_reason ? (
            <Notice>{job.review_reason}</Notice>
          ) : null}
          <Detail label={t('jobs.category')} value={pick(job, 'category')} />
          <Detail label={t('jobs.description')} value={job.description} />
          <Detail label={t('jobs.experience')} value={job.experience} />
          <Detail label={t('jobs.eligibility')} value={job.eligibility} />
          <Detail label={t('jobs.pay')} value={job.compensation} />
          <Detail label={t('jobs.deadline')} value={date(job.deadline)} />
          <Notice>{t('jobs.safety')}</Notice>
          {job.status === 'approved' && (
            <Section title={t('jobs.apply')}>
              {job.contact_locked ? (
                <>
                  <Notice>{t('jobs.locked')}</Notice>
                  <Button icon="crown" title={t('membership.see')} onPress={() => memberOnly(() => navigation.navigate('Membership'))} />
                </>
              ) : (
                <Txt selectable>{job.apply_value}</Txt>
              )}
              {!job.contact_locked && <Button
                icon="external-link"
                title={t(`jobs.apply.${job.apply_method}`)}
                onPress={() => {
                  // Kept in Jobs Applied, so members can keep track.
                  if (ready && !job.is_mine) api.post(`/jobs/${job.id}/applied`).catch(() => {});
                  openLink(applyUrl, t('error.link'));
                }}
              />}
            </Section>
          )}
          {job.is_mine ? (
            <>
              {['pending', 'correction_requested'].includes(job.status) && (
                <Button
                  title={t('jobs.edit')}
                  onPress={() => navigation.navigate('JobForm', { job })}
                />
              )}
              {['pending', 'correction_requested', 'approved'].includes(
                job.status,
              ) && (
                <Button
                  kind="danger"
                  title={t('jobs.close')}
                  busy={close.isPending}
                  onPress={confirmClose}
                />
              )}
            </>
          ) : (
            <Button
              kind="secondary"
              icon="flag"
              title={t('jobs.report')}
              onPress={() =>
                memberOnly(() =>
                  navigation.navigate('Report', { type: 'job', id }),
                )
              }
            />
          )}
        </>
      )}
    </Page>
  );
}

/** Returns the date this many days from today, as YYYY-MM-DD in the phone's time zone. */
function inDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
    2,
    '0',
  )}-${String(d.getDate()).padStart(2, '0')}`;
}

export function JobFormScreen() {
  const { t } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const job = useRoute().params?.job;
  const categories = useCategories();
  const [form, setForm] = useState({
    category_id: job?.category_id ?? '',
    title: job?.title ?? '',
    organisation: job?.organisation ?? '',
    description: job?.description ?? '',
    location: job?.location ?? '',
    experience: job?.experience ?? '',
    eligibility: job?.eligibility ?? '',
    compensation: job?.compensation ?? '',
    apply_method: job?.apply_method ?? 'email',
    apply_value: job?.apply_value ?? '',
    deadline: job?.deadline ?? '',
  });
  const set = key => value =>
    setForm(current => ({ ...current, [key]: value }));
  const save = useAction(
    () => (job ? api.put(`/jobs/${job.id}`, form) : api.post('/jobs', form)),
    {
      refresh: ['/jobs'],
      onSuccess: () => {
        navigation.goBack();
        Alert.alert(t('jobs.sent'), t('jobs.sentHint'));
      },
    },
  );
  const deadlines = [7, 15, 30, 60, 90].map(inDays);
  if (form.deadline && !deadlines.includes(form.deadline))
    deadlines.unshift(form.deadline);
  const complete =
    form.category_id &&
    form.deadline &&
    form.title.trim().length >= 5 &&
    form.description.trim().length >= 30 &&
    form.organisation.trim().length >= 2 &&
    form.location.trim().length >= 2 &&
    form.apply_value.trim().length >= 5;
  const keyboard = { email: 'email-address', phone: 'phone-pad', url: 'url' }[
    form.apply_method
  ];
  const optional = t('common.optional');
  return (
    <Page>
      <Txt color={colors.muted}>{t('jobs.formHint')}</Txt>
      <Choices
        label={t('jobs.category')}
        options={categories}
        value={form.category_id}
        onChange={set('category_id')}
      />
      <Field
        label={t('jobs.title')}
        value={form.title}
        onChangeText={set('title')}
        maxLength={120}
      />
      <Field
        label={t('jobs.organisation')}
        value={form.organisation}
        onChangeText={set('organisation')}
        maxLength={120}
      />
      <Field
        label={t('jobs.description')}
        value={form.description}
        onChangeText={set('description')}
        multiline
        maxLength={4000}
        hint={t('jobs.descriptionHint')}
      />
      <Field
        label={t('jobs.location')}
        value={form.location}
        onChangeText={set('location')}
        maxLength={120}
      />
      <Field
        label={t('jobs.experience')}
        value={form.experience}
        onChangeText={set('experience')}
        maxLength={200}
        hint={optional}
      />
      <Field
        label={t('jobs.eligibility')}
        value={form.eligibility}
        onChangeText={set('eligibility')}
        multiline
        maxLength={500}
        hint={optional}
      />
      <Field
        label={t('jobs.pay')}
        value={form.compensation}
        onChangeText={set('compensation')}
        maxLength={200}
        hint={optional}
      />
      <Choices
        label={t('jobs.deadline')}
        options={deadlines.map(d => ({ id: d, name: date(d) }))}
        value={form.deadline}
        onChange={set('deadline')}
      />
      <Choices
        label={t('jobs.apply')}
        options={['email', 'phone', 'url'].map(id => ({
          id,
          name: t(`jobs.method.${id}`),
        }))}
        value={form.apply_method}
        onChange={set('apply_method')}
      />
      <Field
        label={t(`jobs.method.${form.apply_method}`)}
        value={form.apply_value}
        onChangeText={set('apply_value')}
        keyboardType={keyboard}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={300}
        placeholder={form.apply_method === 'url' ? 'https://' : undefined}
      />
      <Button
        title={t('jobs.send')}
        busy={save.isPending}
        disabled={!complete}
        onPress={() => save.mutate()}
      />
    </Page>
  );
}

const s = StyleSheet.create({
  tools: { padding: 16, paddingBottom: 8, gap: 10 },
  job: { padding: 16, gap: 4, backgroundColor: colors.surface },
});
