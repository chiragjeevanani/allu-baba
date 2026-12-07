import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import PagedList from '../components/PagedList';
import PostCard from '../components/PostCard';
import { BrandIcon } from '../components/brand';
import { Pressy, Wiggle } from '../components/motion';
import {
  Art,
  Avatar,
  Button,
  Choices,
  Field,
  Icon,
  MenuItem,
  Notice,
  Page,
  Poster,
  Row,
  Section,
  Status,
  Ticket,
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
import { api } from '../lib/api';
import { openLink } from '../lib/links';
import { youtubeId, youtubeThumb } from '../lib/video';
import { colors, posterColors } from '../theme';
import { useDelayed } from './FeedScreens';

/** One coloured block in the Discover mosaic. Matches .tile-block on the website. */
function Block({ name, icon, colour, tall, wide }) {
  const { t } = useApp();
  const navigation = useNavigation();
  const [background, text] = posterColors[colour];
  return (
    <Pressy
      accessibilityRole="button"
      onPress={() => navigation.navigate(name)}
      style={({ pressed }) => [
        s.block,
        { backgroundColor: background },
        tall && s.blockTall,
        wide && s.blockWide,
        pressed && s.dim,
      ]}
    >
      <Icon name={icon} size={30} color={text} />
      <View style={s.blockText}>
        <Txt kind="heading" color={text}>
          {t(`discover.${name}`)}
        </Txt>
        <Txt kind="small" color={text}>
          {t(`discover.${name}Hint`)}
        </Txt>
      </View>
    </Pressy>
  );
}

export function DiscoverScreen() {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  const movies = useGet('/movies?limit=12').data?.items ?? [];
  return (
    <Page style={s.noPadding}>
      <View style={s.padded}>
        <Ticket
          tone="accent"
          label={t('discover.Tickets')}
          onPress={() => navigation.navigate('Tickets')}
          stub={<Icon name="ticket" size={30} color={colors.onAccent} />}
        >
          <Txt kind="title" color={colors.onAccent}>
            {t('discover.Tickets')}
          </Txt>
          <Txt color={colors.onAccent}>{t('discover.TicketsHint')}</Txt>
        </Ticket>
      </View>
      {movies.length > 0 && (
        <View style={s.rail}>
          <Row style={s.railHead}>
            <Txt kind="title" accessibilityRole="header" style={s.flex}>
              {t('discover.Movies')}
            </Txt>
            <Pressy
              accessibilityRole="button"
              onPress={() => navigation.navigate('Movies')}
              style={s.seeAll}
            >
              <Txt kind="label" color={colors.accent}>
                {t('common.seeAll')}
              </Txt>
            </Pressy>
          </Row>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.railItems}
          >
            {movies.map(movie => (
              <Pressy
                key={movie.id}
                accessibilityRole="button"
                onPress={() => navigation.navigate('Movie', { id: movie.id })}
                style={s.railItem}
              >
                <Poster
                  url={movie.poster_url}
                  title={pick(movie, 'title')}
                  seed={movie.id}
                  width={124}
                />
                <Txt kind="label" numberOfLines={2}>
                  {pick(movie, 'title')}
                </Txt>
                <Status value={movie.release_status} />
              </Pressy>
            ))}
          </ScrollView>
        </View>
      )}
      <View style={s.mosaic}>
        <Block name="Ott" icon="tv" colour={2} wide />
        <Row style={s.mosaicRow}>
          <Block name="News" icon="newspaper" colour={3} tall />
          <View style={s.mosaicColumn}>
            <Block name="Watch" icon="circle-play" colour={4} />
            <Block name="Jobs" icon="briefcase" colour={5} />
          </View>
        </Row>
        <Block name="Celebrities" icon="star" colour={1} wide />
      </View>
      <FanOfTheDayInvite />
    </Page>
  );
}

function FanOfTheDayInvite() {
  const { t } = useApp();
  const navigation = useNavigation();
  return (
    <View style={s.padded}>
      <Ticket
        tone="red"
        label={t('discover.FanOfTheDay')}
        onPress={() => navigation.navigate('FanOfTheDay')}
        stub={
          <Wiggle>
            <Icon name="trophy" size={30} color={colors.onRed} />
          </Wiggle>
        }
      >
        <Txt kind="title" color={colors.onRed}>
          {t('discover.FanOfTheDay')}
        </Txt>
        <Txt color={colors.onRed}>{t('discover.FanOfTheDayHint')}</Txt>
      </Ticket>
    </View>
  );
}

/** A button that opens an official site or app. */
export function LinkButton({ url, title, kind = 'secondary' }) {
  const { t } = useApp();
  return (
    <Button
      kind={kind}
      icon="external-link"
      title={title}
      onPress={() => openLink(url, t('error.link'))}
    />
  );
}

function useLanguages() {
  return (useGet('/languages', { staleTime: 600000 }).data?.items ?? []).map(
    l => ({ id: l.code, name: l.native_name }),
  );
}

function SearchHeader({ text, setText, placeholder, children }) {
  return (
    <View>
      <View style={s.search}>
        <Field
          placeholder={placeholder}
          value={text}
          onChangeText={setText}
          maxLength={80}
          returnKeyType="search"
        />
      </View>
      {children}
    </View>
  );
}

function MovieRow({ movie, children }) {
  const { pick } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  return (
    <View style={s.item}>
      <Pressy
        accessibilityRole="button"
        style={s.itemMain}
        onPress={() => navigation.navigate('Movie', { id: movie.id })}
      >
        <Poster url={movie.poster_url} title={pick(movie, 'title')} />
        <View style={s.flex}>
          <Txt kind="heading">{pick(movie, 'title')}</Txt>
          <Status value={movie.release_status} />
          {movie.release_date && (
            <Txt kind="small" color={colors.muted}>
              {date(movie.release_date)}
            </Txt>
          )}
          {movie.locations?.length > 0 && (
            <Txt kind="small" color={colors.muted}>
              {movie.locations.join(', ')}
            </Txt>
          )}
        </View>
      </Pressy>
      {children}
    </View>
  );
}

/** Each booking site is a marigold ticket stub that opens the provider. */
function TicketLinks({ links }) {
  const { t } = useApp();
  return (
    <View style={s.links}>
      {links.map(link => (
        <Ticket
          key={link.id}
          tone="accent"
          notch={colors.surface}
          label={link.provider}
          onPress={() => openLink(link.url, t('error.link'))}
        >
          <Txt kind="heading" color={colors.onAccent}>
            {link.provider}
          </Txt>
          {link.city ? (
            <Txt kind="small" color={colors.onAccent}>
              {link.city}
            </Txt>
          ) : null}
        </Ticket>
      ))}
    </View>
  );
}

export function TicketsScreen() {
  const { t } = useApp();
  const [text, setText] = useState('');
  const [city, setCity] = useState('');
  const cities = useGet('/tickets/cities').data?.items ?? [];
  return (
    <PagedList
      result={usePaged('/tickets', { q: useDelayed(text.trim()), city })}
      empty={t('tickets.empty')}
      header={
        <SearchHeader
          text={text}
          setText={setText}
          placeholder={t('movies.search')}
        >
          <Txt kind="small" color={colors.muted} style={s.note}>
            {t('tickets.note')}
          </Txt>
          {cities.length > 0 && (
            <Choices
              scroll
              optional
              options={cities.map(c => ({ id: c, name: c }))}
              value={city}
              onChange={setCity}
            />
          )}
        </SearchHeader>
      }
      renderItem={({ item }) => (
        <MovieRow movie={item}>
          <TicketLinks links={item.ticket_links} />
        </MovieRow>
      )}
    />
  );
}

/** The film languages members can filter movies by. */
const MOVIE_LANGUAGES = ['te', 'hi', 'ta', 'ml', 'kn', 'en'];

export function MoviesScreen() {
  const { t } = useApp();
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [movieLanguage, setMovieLanguage] = useState('');
  const statuses = [
    'in_cinemas',
    'upcoming',
    'announced',
    'released',
    'postponed',
  ];
  return (
    <PagedList
      result={usePaged('/movies', { q: useDelayed(text.trim()), status, language: movieLanguage })}
      empty={t('movies.empty')}
      header={
        <SearchHeader
          text={text}
          setText={setText}
          placeholder={t('movies.search')}
        >
          <Choices
            scroll
            optional
            options={MOVIE_LANGUAGES.map(id => ({ id, name: t(`movies.lang.${id}`) }))}
            value={movieLanguage}
            onChange={setMovieLanguage}
          />
          <Choices
            scroll
            optional
            options={statuses.map(id => ({ id, name: t(`status.${id}`) }))}
            value={status}
            onChange={setStatus}
          />
        </SearchHeader>
      }
      renderItem={({ item }) => <MovieRow movie={item} />}
    />
  );
}

function FollowButton({ type, item, refresh }) {
  const { t } = useApp();
  const memberOnly = useMemberOnly();
  const path = `/users/me/favourites/${type}/${item.id}`;
  const follow = useAction(
    () => (item.following ? api.del(path) : api.put(path)),
    { refresh },
  );
  return (
    <Button
      kind={item.following ? 'secondary' : 'primary'}
      title={t(item.following ? 'profile.unfollow' : 'profile.follow')}
      busy={follow.isPending}
      onPress={() => memberOnly(() => follow.mutate())}
    />
  );
}

/** Recent fan posts about a movie or star, which is where members share reviews. */
function Discussion({ params, startPost }) {
  const { t } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const posts = usePaged('/posts', { ...params, feed: 'latest' });
  return (
    <Section title={t('movies.discussion')}>
      {startPost && (
        <Button
          kind="secondary"
          icon="square-pen"
          title={t('movies.writePost')}
          onPress={() =>
            memberOnly(() => navigation.navigate('CreatePost', startPost))
          }
        />
      )}
      {posts.isSuccess && posts.items.length === 0 && (
        <Txt color={colors.muted}>{t('movies.noPosts')}</Txt>
      )}
      <View style={s.posts}>
        {posts.items.slice(0, 20).map(post => (
          <PostCard key={post.id} post={post} />
        ))}
      </View>
    </Section>
  );
}

export function MovieScreen() {
  const { t, pick } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const { id } = useRoute().params;
  const result = useGet(`/movies/${id}`);
  const movie = result.data;
  const other =
    movie &&
    (pick(movie, 'title') === movie.title ? movie.title_te : movie.title);
  return (
    <Page result={result} style={s.noTop}>
      {movie && (
        <>
          <Art
            url={movie.poster_url}
            title={pick(movie, 'title')}
            seed={movie.id}
            bare
            fade
            drift
            style={s.hero}
          >
            <View style={s.heroText}>
              <Txt kind="display" accessibilityRole="header">
                {pick(movie, 'title')}
              </Txt>
              {other ? (
                <Txt kind="heading" color={colors.accent}>
                  {other}
                </Txt>
              ) : null}
            </View>
          </Art>
          <Row style={s.wrap}>
            <Status value={movie.release_status} />
            <Txt color={colors.muted}>
              {[
                date(movie.release_date),
                ...movie.genres.map(g => pick(g, 'name')),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Txt>
          </Row>
          <FollowButton
            type="movie"
            item={movie}
            refresh={['/movies', '/profiles', '/posts']}
          />
          {movie.synopsis ? <Txt>{movie.synopsis}</Txt> : null}
          {movie.ticket_links.length > 0 && (
            <Section title={t('discover.Tickets')}>
              {/* The stubs' notches match this page's background. */}
              <Txt kind="small" color={colors.muted}>
                {t('tickets.note')}
              </Txt>
              <TicketLinks links={movie.ticket_links} />
            </Section>
          )}
          {movie.ott.length > 0 && (
            <Section title={t('discover.Ott')}>
              {movie.ott.map(item => (
                <MenuItem
                  key={item.id}
                  title={item.platform}
                  detail={t(`status.${item.status}`)}
                  onPress={() =>
                    navigation.navigate('OttRelease', { id: item.id })
                  }
                />
              ))}
            </Section>
          )}
          {movie.cast_members.length > 0 && (
            <Section title={t('movies.cast')}>
              {movie.cast_members.map(person => (
                <MenuItem
                  key={person.id}
                  title={pick(person, 'name')}
                  detail={t(`profession.${person.profession}`)}
                  onPress={() =>
                    navigation.push('Celebrity', { id: person.id })
                  }
                />
              ))}
            </Section>
          )}
          <Discussion params={{ movie_id: id }} startPost={{ movie: id }} />
        </>
      )}
    </Page>
  );
}

export function CelebritiesScreen() {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  const [text, setText] = useState('');
  const [profession, setProfession] = useState('');
  return (
    <PagedList
      result={usePaged('/celebrities', {
        q: useDelayed(text.trim()),
        profession,
      })}
      gap={false}
      empty={t('celebrities.empty')}
      header={
        <SearchHeader
          text={text}
          setText={setText}
          placeholder={t('celebrities.search')}
        >
          <Choices
            scroll
            optional
            options={['actor', 'actress', 'director', 'other'].map(id => ({
              id,
              name: t(`profession.${id}`),
            }))}
            value={profession}
            onChange={setProfession}
          />
        </SearchHeader>
      }
      renderItem={({ item }) => (
        <MenuItem
          icon="star"
          title={pick(item, 'name')}
          detail={t(`profession.${item.profession}`)}
          onPress={() => navigation.navigate('Celebrity', { id: item.id })}
        />
      )}
    />
  );
}

export function CelebrityScreen() {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  const { id } = useRoute().params;
  const result = useGet(`/celebrities/${id}`);
  const person = result.data;
  return (
    <Page result={result}>
      {person && (
        <>
          <Row style={s.top}>
            {person.photo_url && (
              <Poster
                url={person.photo_url}
                title={pick(person, 'name')}
                width={112}
              />
            )}
            <View style={s.flex}>
              <Txt kind="title" accessibilityRole="header">
                {pick(person, 'name')}
              </Txt>
              <Txt color={colors.muted}>
                {t(`profession.${person.profession}`)}
              </Txt>
              <Txt color={colors.muted}>
                {t('celebrities.followers', { n: person.followers })}
              </Txt>
            </View>
          </Row>
          <FollowButton
            type="celebrity"
            item={person}
            refresh={['/celebrities', '/profiles', '/posts']}
          />
          {person.bio ? <Txt>{person.bio}</Txt> : null}
          {person.movies.length > 0 && (
            <Section title={t('discover.Movies')}>
              {person.movies.map(movie => (
                <MenuItem
                  key={movie.id}
                  title={pick(movie, 'title')}
                  onPress={() => navigation.push('Movie', { id: movie.id })}
                />
              ))}
            </Section>
          )}
          <Discussion params={{ celebrity_id: id }} />
        </>
      )}
    </Page>
  );
}

/** Never shows an unconfirmed date as if it were certain. */
function OttDate({ release }) {
  const { t } = useApp();
  const { date } = useFormat();
  if (!release.release_date || release.status === 'removed') return null;
  return (
    <Txt kind="small" color={release.is_confirmed ? colors.muted : colors.wait}>
      {release.is_confirmed
        ? date(release.release_date)
        : t('ott.tentative', { date: date(release.release_date) })}
    </Txt>
  );
}

function OttRow({ release }) {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  return (
    <Pressy
      accessibilityRole="button"
      style={[s.item, s.itemMain]}
      onPress={() => navigation.push('OttRelease', { id: release.id })}
    >
      <Poster url={release.poster_url} title={pick(release, 'title')} />
      <View style={s.flex}>
        <Txt kind="heading">{pick(release, 'title')}</Txt>
        <Txt kind="small" color={colors.muted}>
          {release.platform} · {t(`ott.${release.content_type}`)}
        </Txt>
        <Status value={release.status} />
        <OttDate release={release} />
      </View>
    </Pressy>
  );
}

/** The OTT platforms the client listed, each opening its own app or site. */
function OttPlatforms({ platforms }) {
  const { t } = useApp();
  return (
    <View style={s.ottGrid}>
      <Txt kind="heading">{t('ott.platforms')}</Txt>
      <View style={s.ottCells}>
        {platforms.map(p => (
          <Pressy
            key={p.id}
            accessibilityRole="link"
            onPress={() => openLink(p.homepage_url, t('error.link'))}
            scaleTo={0.96}
            style={s.ottCard}
          >
            <Avatar person={{ display_name: p.name, avatar_url: p.logo_url }} size={44} />
            <View style={s.flex}>
              <Txt kind="label" color={colors.cream} numberOfLines={1}>
                {p.name}
              </Txt>
              {p.tagline ? (
                <Txt style={s.ottTagline} color={colors.muted} numberOfLines={1}>
                  {p.tagline}
                </Txt>
              ) : null}
            </View>
          </Pressy>
        ))}
      </View>
    </View>
  );
}

export function OttScreen() {
  const { t } = useApp();
  const languages = useLanguages();
  const platforms = useGet('/ott-platforms').data?.items ?? [];
  const [text, setText] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [f, setF] = useState({
    platform_id: '',
    language: '',
    content_type: '',
    status: '',
  });
  const set = key => value => setF(current => ({ ...current, [key]: value }));
  const active = Object.values(f).filter(Boolean).length;
  const statuses = [
    'upcoming',
    'released',
    'delayed',
    'unconfirmed',
    'removed',
  ];
  return (
    <PagedList
      result={usePaged('/ott-releases', { q: useDelayed(text.trim()), ...f })}
      empty={t('ott.empty')}
      renderItem={({ item }) => <OttRow release={item} />}
      header={
        <SearchHeader
          text={text}
          setText={setText}
          placeholder={t('ott.search')}
        >
          <OttPlatforms platforms={platforms} />
          <Choices
            scroll
            options={[
              { id: '', name: t('ott.allLanguages') },
              { id: 'te', name: t('ott.telugu') },
              { id: 'hi', name: t('ott.hindi') },
            ]}
            value={f.language}
            onChange={set('language')}
          />
          <Choices
            scroll
            optional
            options={platforms}
            value={f.platform_id}
            onChange={set('platform_id')}
          />
          <View style={s.search}>
            <Button
              kind="secondary"
              title={
                active ? t('ott.filtersOn', { n: active }) : t('ott.filters')
              }
              onPress={() => setShowFilters(!showFilters)}
            />
            {showFilters && (
              <>
                <Choices
                  optional
                  label={t('ott.status')}
                  options={statuses.map(id => ({
                    id,
                    name: t(`status.${id}`),
                  }))}
                  value={f.status}
                  onChange={set('status')}
                />
                <Choices
                  optional
                  label={t('ott.type')}
                  options={['movie', 'series'].map(id => ({
                    id,
                    name: t(`ott.${id}`),
                  }))}
                  value={f.content_type}
                  onChange={set('content_type')}
                />
                <Choices
                  optional
                  label={t('profile.language')}
                  options={languages}
                  value={f.language}
                  onChange={set('language')}
                />
              </>
            )}
          </View>
        </SearchHeader>
      }
    />
  );
}

export function OttReleaseScreen() {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  const { id } = useRoute().params;
  const result = useGet(`/ott-releases/${id}`);
  const r = result.data;
  return (
    <Page result={result}>
      {r && (
        <>
          <Row style={s.top}>
            <Poster url={r.poster_url} title={pick(r, 'title')} width={112} />
            <View style={s.flex}>
              <Txt kind="title" accessibilityRole="header">
                {pick(r, 'title')}
              </Txt>
              <Txt color={colors.muted}>
                {[r.platform, t(`ott.${r.content_type}`), pick(r, 'genre')]
                  .filter(Boolean)
                  .join(' · ')}
              </Txt>
              <Status value={r.status} />
              <OttDate release={r} />
            </View>
          </Row>
          {r.status === 'unconfirmed' && (
            <Notice>{t('ott.unconfirmed')}</Notice>
          )}
          {r.status === 'removed' && <Notice>{t('ott.removed')}</Notice>}
          {r.region_note ? <Notice>{r.region_note}</Notice> : null}
          {r.synopsis ? <Txt>{r.synopsis}</Txt> : null}
          {r.link?.kind === 'title' && (
            <LinkButton
              kind="primary"
              url={r.link.url}
              title={t('ott.openTitle', { platform: r.platform })}
            />
          )}
          {r.link?.kind === 'homepage' && (
            <Section>
              <LinkButton
                url={r.link.url}
                title={t('ott.openHome', { platform: r.platform })}
              />
              <Txt kind="small" color={colors.muted}>
                {t('ott.homeHint')}
              </Txt>
            </Section>
          )}
          {r.movie_id && (
            <Button
              kind="secondary"
              icon="message-circle"
              title={t('ott.discussion')}
              onPress={() => navigation.push('Movie', { id: r.movie_id })}
            />
          )}
          {r.sources.length > 0 && (
            <Section title={t('ott.sources')}>
              {r.sources.map(url => (
                <LinkButton
                  key={url}
                  url={url}
                  title={url.replace(/^https:\/\/(www\.)?/, '').split('/')[0]}
                />
              ))}
            </Section>
          )}
          {r.related.length > 0 && (
            <Section title={t('ott.related')}>
              {r.related.map(item => (
                <OttRow key={item.id} release={item} />
              ))}
            </Section>
          )}
        </>
      )}
    </Page>
  );
}

export function NewsScreen() {
  const { t, pick } = useApp();
  const { ago } = useFormat();
  const navigation = useNavigation();
  const [category, setCategory] = useState('');
  const categories = [
    'announcement',
    'update',
    'trailer',
    'release_date',
    'box_office',
    'celebrity',
    'industry',
    'ott',
  ];
  return (
    <PagedList
      result={usePaged('/news', { category })}
      empty={t('news.empty')}
      header={
        <Choices
          scroll
          optional
          options={categories.map(id => ({ id, name: t(`news.${id}`) }))}
          value={category}
          onChange={setCategory}
        />
      }
      renderItem={({ item }) => (
        <Pressy
          accessibilityRole="button"
          style={s.item}
          onPress={() => navigation.navigate('NewsItem', { id: item.id })}
        >
          <Txt kind="heading">{pick(item, 'title')}</Txt>
          <Txt numberOfLines={3}>{pick(item, 'summary')}</Txt>
          <Txt kind="small" color={colors.muted}>
            {t('news.source', { name: item.publisher })} ·{' '}
            {ago(item.published_at)}
          </Txt>
        </Pressy>
      )}
    />
  );
}

export function NewsItemScreen() {
  const { t, pick } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const { id } = useRoute().params;
  const result = useGet(`/news/${id}`);
  const item = result.data;
  return (
    <Page result={result}>
      {item && (
        <>
          <Txt kind="title" accessibilityRole="header">
            {pick(item, 'title')}
          </Txt>
          <Txt color={colors.muted}>
            {t('news.source', { name: item.publisher })} ·{' '}
            {date(item.published_at)}
          </Txt>
          {item.corrected_at && (
            <Notice>
              {t('news.corrected', { date: date(item.corrected_at) })}
            </Notice>
          )}
          <Txt style={s.article}>{pick(item, 'summary')}</Txt>
          {/* News written by the ALLU BABA team has no outside source. */}
          {item.source_url && (
            <LinkButton
              kind="primary"
              url={item.source_url}
              title={t('news.read', { name: item.publisher })}
            />
          )}
          <Button
            kind="secondary"
            title={t('news.correction')}
            onPress={() =>
              navigation.navigate('Grievance', {
                type: 'correction',
                url: item.source_url ?? '',
              })
            }
          />
        </>
      )}
    </Page>
  );
}

const LIVE = {
  tv: ['watch.tv', 'tv'],
  ott: ['watch.ott', 'clapperboard'],
  fm: ['watch.fm', 'radio'],
};

/** YouTube shortcuts, then the free live TV, OTT and FM links the client supplies. Everything opens outside the app. */
export function WatchScreen() {
  const { t, pick, language } = useApp();
  const navigation = useNavigation();
  const shortcuts = useGet(`/youtube/shortcuts?language=${language}`);
  const videos = (useGet(`/youtube/videos?limit=10&language=${language === 'hi' ? 'hi' : 'te'}`).data?.items ?? []).filter(v => youtubeId(v.url));
  const live = useGet('/live-links').data?.items ?? [];
  return (
    <Page result={shortcuts}>
      <Txt color={colors.muted}>{t('watch.note')}</Txt>
      {shortcuts.data?.items.length > 0 && (
        <Section title={t('watch.youtube')}>
          <View style={s.shortcuts}>
            {shortcuts.data.items.map((item, index) => {
              const [background, text] =
                posterColors[1 + (index % (posterColors.length - 1))];
              return (
                <Pressy
                  key={item.id}
                  accessibilityRole="link"
                  onPress={() => openLink(item.url, t('error.link'))}
                  style={({ pressed }) => [
                    s.shortcut,
                    { backgroundColor: background },
                    pressed && s.dim,
                  ]}
                >
                  <BrandIcon name="youtube" size={34} />
                  <Txt kind="heading" color={text}>
                    {pick(item, 'title')}
                  </Txt>
                </Pressy>
              );
            })}
          </View>
        </Section>
      )}
      {videos.length > 0 && (
        <Section title={t('watch.videos')}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.videoRow}>
            {videos.map(video => (
              <Pressy
                key={video.id}
                accessibilityRole="button"
                accessibilityLabel={`${t('player.play')}: ${video.title}`}
                onPress={() => navigation.navigate('Player', { id: youtubeId(video.url), title: video.title })}
                style={s.videoCard}
              >
                <Image source={{ uri: youtubeThumb(youtubeId(video.url)) }} style={s.videoThumb} />
                <View style={s.videoPlay}>
                  <BrandIcon name="youtube" size={40} />
                </View>
                <Txt kind="small" color={colors.cream} numberOfLines={2} style={s.videoTitle}>
                  {video.title}
                </Txt>
              </Pressy>
            ))}
          </ScrollView>
        </Section>
      )}
      {Object.entries(LIVE).map(([kind, [title, icon]]) => {
        // Only channels with a working link, each with its own logo.
        const items = live.filter(item => item.kind === kind && item.url);
        if (!items.length) return null;
        return (
          <Section key={kind} title={t(title)}>
            {items.map(item => (
              <Pressy
                key={item.id}
                accessibilityRole="link"
                onPress={() => openLink(item.url, t('error.link'))}
                style={({ pressed }) => [s.watch, pressed && s.dim]}
              >
                <View style={s.liveIcon}>
                  {item.logo_url ? <Avatar person={{ display_name: item.name, avatar_url: item.logo_url }} size={40} /> : <Icon name={icon} color={colors.accent} />}
                </View>
                <View style={s.flex}>
                  <Txt kind="label">{item.name}</Txt>
                  {item.description ? (
                    <Txt kind="small" color={colors.muted}>
                      {item.description}
                    </Txt>
                  ) : null}
                </View>
                <Icon name="external-link" size={18} color={colors.muted} />
              </Pressy>
            ))}
          </Section>
        );
      })}
      {!shortcuts.data?.items.length && !live.length && (
        <Txt color={colors.muted}>{t('watch.empty')}</Txt>
      )}
    </Page>
  );
}

const s = StyleSheet.create({
  ottGrid: { gap: 10, paddingHorizontal: 16 },
  ottCells: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  ottCard: {
    width: '48%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(245, 184, 58, 0.5)',
    backgroundColor: colors.surface,
  },
  ottTagline: { fontSize: 11, lineHeight: 14 },
  flex: { flex: 1 },
  dim: { opacity: 0.6 },
  wrap: { flexWrap: 'wrap' },
  noPadding: { padding: 0, gap: 22 },
  noTop: { paddingTop: 0 },
  padded: { paddingHorizontal: 16 },
  rail: { gap: 10 },
  railHead: { paddingHorizontal: 16 },
  seeAll: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  railItems: { gap: 14, paddingHorizontal: 16 },
  railItem: { width: 124, gap: 6 },
  mosaic: { gap: 12, paddingHorizontal: 16 },
  mosaicRow: { gap: 12, alignItems: 'stretch' },
  mosaicColumn: { flex: 1, gap: 12 },
  // Blocks grow to fit their text and never shrink below it. Only the tall one shares the row's width evenly.
  block: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: 'auto',
    minHeight: 124,
    padding: 16,
    borderRadius: 16,
    justifyContent: 'space-between',
    gap: 12,
  },
  blockTall: { flexBasis: 0, minHeight: 260 },
  blockWide: { flexGrow: 0, minHeight: 112 },
  blockText: { gap: 2 },
  hero: { marginHorizontal: -16, aspectRatio: 4 / 5 },
  heroText: { position: 'absolute', left: 16, right: 16, bottom: 16, gap: 2 },
  article: { fontSize: 17, lineHeight: 27 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  shortcut: {
    width: '47%',
    flexGrow: 1,
    minHeight: 112,
    padding: 16,
    borderRadius: 16,
    justifyContent: 'space-between',
  },
  liveIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  top: { alignItems: 'flex-start', gap: 16 },
  search: { paddingHorizontal: 16, paddingVertical: 10, gap: 14 },
  note: { paddingHorizontal: 16, paddingBottom: 8 },
  item: { padding: 16, gap: 10, backgroundColor: colors.surface },
  itemMain: { flexDirection: 'row', gap: 14 },
  links: { gap: 8 },
  posts: { gap: 10, marginHorizontal: -16 },
  watch: {
    minHeight: 68,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  off: { opacity: 0.6 },
  videoRow: { gap: 10 },
  videoCard: { width: 200, gap: 6 },
  videoThumb: { width: 200, height: 112, borderRadius: 12, backgroundColor: '#000' },
  videoPlay: { position: 'absolute', top: 36, left: 80 },
  videoTitle: { fontWeight: '600' },
});
