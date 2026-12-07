import { label } from '../utils/format'

export const options = (...keys) => keys.map((id) => ({ id, name: label(id) }))
const from = (name) => `/admin/options/${name}`

const name = { name: 'name', label: 'Name', required: true, max: 120 }
const nameTe = { name: 'name_te', label: 'Name in Telugu', max: 120 }
const title = { name: 'title', label: 'Title', required: true, max: 200 }
const titleTe = { name: 'title_te', label: 'Title in Telugu', max: 200 }
const active = { name: 'is_active', label: 'Show to members', type: 'checkbox', initial: true }
const featured = { name: 'is_featured', label: 'Feature this', type: 'checkbox' }
const order = { name: 'sort_order', label: 'Position', type: 'number', min: 0, hint: 'Lower numbers come first.' }
const language = { name: 'language', label: 'Language', type: 'remote', source: from('languages'), required: true, initial: 'te' }
const domains = { name: 'domains', label: 'Approved domains', type: 'lines', rows: 3, required: true, hint: 'One per line, such as example.com. Links to any other site are refused.' }
const rights = { name: 'image_rights', label: 'Image owner or permission', max: 300, hint: 'Needed if you add an image.' }
const availability = { name: 'availability', label: 'Availability', type: 'select', required: true, initial: 'available', options: options('available', 'region_restricted', 'unavailable') }
const link = (key, text, extra) => ({ name: key, label: text, url: true, max: 1000, required: true, hint: 'A full https:// link on an approved domain.', ...extra })

const LIVE_KINDS = { tv: 'Live TV', news: 'Live news', fm: 'Live radio', ott: 'Free OTT', website: 'Film news website' }
const PROFESSIONS = options('actor', 'actress', 'director', 'music_director', 'singer', 'dancer', 'producer', 'comedian', 'villain', 'other')
const logo = { name: 'logo_media_id', label: 'Logo', type: 'media', nullable: true }

const c = (key, text, type) => ({ key, label: text, type })
const live = c('is_active', 'Shown', 'bool')

/** Columns and form fields for data that only needs a list, add, edit and delete. */
export const RESOURCES = {
  movies: {
    title: 'Movies', one: 'movie',
    columns: [c('title', 'Title'), c('title_te', 'Telugu title'), c('language', 'Language'), c('release_date', 'Release date', 'date'), c('release_status', 'Status', 'status'), live],
    fields: [title, titleTe, language, { name: 'release_date', label: 'Release date', type: 'date', nullable: true },
      { name: 'release_status', label: 'Release status', type: 'select', required: true, initial: 'announced', options: options('announced', 'upcoming', 'in_cinemas', 'released', 'postponed') },
      { name: 'synopsis', label: 'Short synopsis', type: 'textarea', max: 2000 },
      { name: 'locations', label: 'Cities', type: 'lines', rows: 3, hint: 'One per line.' },
      { name: 'genre_ids', label: 'Genres', type: 'remoteMany', source: from('genres') },
      { name: 'cast_ids', label: 'Cast and director', type: 'remoteMany', source: from('celebrities') },
      { name: 'poster_media_id', label: 'Poster', type: 'media', nullable: true }, rights, active],
  },
  celebrities: {
    title: 'Celebrities', one: 'celebrity',
    columns: [c('name', 'Name'), c('name_te', 'Telugu name'), c('profession', 'Profession', 'label'), live],
    fields: [name, nameTe, { name: 'profession', label: 'Profession', type: 'select', required: true, options: PROFESSIONS },
      { name: 'bio', label: 'Short bio', type: 'textarea', max: 2000 }, { name: 'photo_media_id', label: 'Photo', type: 'media', nullable: true }, rights, active],
  },
  genres: { title: 'Genres', one: 'genre', columns: [c('name', 'Name'), c('name_te', 'Telugu name')], fields: [name, nameTe] },
  'ticket-providers': {
    title: 'Ticket providers', one: 'provider', description: 'Shown on Book Tickets. Removing a domain immediately hides every link that uses it.',
    columns: [c('name', 'Name'), c('description', 'Description'), c('domains', 'Approved domains'), c('sort_order', 'Position', 'number'), live],
    fields: [name, { name: 'description', label: 'Description', max: 200 }, domains, link('homepage_url', 'Homepage', { required: false, nullable: true }),
      { name: 'city_url', label: 'Link for a city', max: 300, hint: 'Optional. Write {city} where the city goes, such as https://in.bookmyshow.com/explore/movies-{city}' }, logo, order, active],
  },
  'ticket-links': {
    title: 'Booking links', one: 'booking link', description: 'Members book on the provider’s own site. Tickets are never sold here.',
    columns: [c('movie', 'Movie'), c('provider', 'Provider'), c('city', 'City'), c('url', 'Link'), c('sort_order', 'Position', 'number'), live],
    fields: [{ name: 'movie_id', label: 'Movie', type: 'remote', source: from('movies'), required: true },
      { name: 'provider_id', label: 'Provider', type: 'remote', source: from('ticket-providers'), required: true },
      link('url', 'Booking page'), { name: 'city', label: 'City', max: 80, hint: 'Leave blank to show it in every city.' }, order, active],
  },
  'ott-platforms': {
    title: 'OTT platforms', one: 'platform', columns: [c('name', 'Name'), c('tagline', 'Tagline'), c('homepage_url', 'Homepage'), c('sort_order', 'Position', 'number'), live],
    fields: [name, { name: 'tagline', label: 'Tagline', max: 120, hint: 'Such as “Movies, Series & Originals”.' }, link('homepage_url', 'Homepage'), domains, logo, order, active],
  },
  'ott-releases': {
    title: 'OTT releases', one: 'release', description: 'A release needs an official source before it can be shown as confirmed.',
    columns: [c('title', 'Title'), c('platform', 'Platform'), c('content_type', 'Type', 'label'), c('release_date', 'Date', 'date'), c('status', 'Status', 'status'), c('is_featured', 'Featured', 'bool'), live],
    fields: [title, titleTe, { name: 'platform_id', label: 'Platform', type: 'remote', source: from('ott-platforms'), required: true },
      { name: 'content_type', label: 'Type', type: 'select', required: true, options: options('movie', 'series') }, language,
      { name: 'genre_id', label: 'Genre', type: 'remote', source: from('genres'), nullable: true },
      { name: 'status', label: 'Release status', type: 'select', required: true, initial: 'unconfirmed', options: [...options('unconfirmed', 'upcoming', 'released', 'delayed'), { id: 'removed', name: 'Removed or unavailable' }] },
      { name: 'release_date', label: 'Release date', type: 'date', nullable: true },
      { name: 'source_urls', label: 'Official sources', type: 'lines', rows: 3, hint: 'One https:// link per line. Required unless the release is unconfirmed or removed.' },
      link('destination_url', 'Link to this title on the platform', { required: false, nullable: true, hint: 'If blank, members get the platform’s homepage, clearly labelled.' }),
      { name: 'region_note', label: 'Region note', max: 300, hint: 'For example, “Not available outside India”.' },
      { name: 'movie_id', label: 'Related movie', type: 'remote', source: from('movies'), nullable: true, hint: 'Links this release to fan posts about the movie.' },
      { name: 'synopsis', label: 'Short synopsis', type: 'textarea', max: 1000 }, { name: 'poster_media_id', label: 'Poster', type: 'media', nullable: true }, rights, featured, active],
  },
  'club-categories': {
    title: 'Club categories', one: 'category', description: 'The categories on the Clubs tab, such as Hero or Movie Lovers. “Top” lists the official clubs of stars with the chosen profession.',
    columns: [c('name', 'Name'), c('tagline', 'Tagline'), c('profession', 'Top stars', 'label'), c('sort_order', 'Position', 'number'), live],
    fields: [name, nameTe, { name: 'name_hi', label: 'Name in Hindi', max: 60 }, { name: 'tagline', label: 'Tagline', max: 120 },
      { name: 'profession', label: 'Top stars are', type: 'select', nullable: true, options: PROFESSIONS, hint: 'Leave empty for categories without stars, such as Movie Lovers.' },
      { name: 'club_id', label: 'The category’s own club', type: 'remote', source: from('clubs'), nullable: true, hint: 'Members join this club from the category page.' },
      { name: 'banner_media_id', label: 'Banner', type: 'media', nullable: true }, order, active],
  },
  designations: {
    title: 'Designations', one: 'designation',
    description: 'What members call themselves when they sign up. Free titles are open to everyone; Premium titles need the Regular or Super plan; Super Premium titles need the Super plan.',
    columns: [c('name', 'Name'), c('name_te', 'Telugu name'), c('name_hi', 'Hindi name'), c('plan', 'Needs plan', 'label'), c('sort_order', 'Position', 'number'), live],
    fields: [{ ...name, max: 60 }, { ...nameTe, max: 60 }, { name: 'name_hi', label: 'Name in Hindi', max: 60 },
      { name: 'plan', label: 'Who can choose this', type: 'select', nullable: true, options: [{ id: 'regular', name: 'Premium (Regular plan or above)' }, { id: 'super', name: 'Super Premium (Super plan)' }], hint: 'Leave empty for titles every member can choose.' }, order, active],
  },
  'job-categories': { title: 'Job categories', one: 'category', columns: [c('name', 'Name'), c('name_te', 'Telugu name'), live], fields: [name, nameTe, active] },
  'news-sources': {
    title: 'Approved news sources', one: 'source', editPermission: 'news_publish', description: 'News can only link to the sources on this list.',
    columns: [c('name', 'Publisher'), c('domains', 'Approved domains'), c('feed_url', 'Feed'), c('permission_note', 'Permission'), c('is_active', 'Approved', 'bool')],
    fields: [name, domains, link('feed_url', 'Feed (RSS or Atom)', { required: false, nullable: true }),
      { name: 'permission_note', label: 'Permission to use the feed', type: 'textarea', max: 500, hint: 'Needed before you can import headlines.' }, { ...active, label: 'Approved for use' }],
  },
  'youtube-shortcuts': {
    title: 'YouTube shortcuts', one: 'shortcut', description: 'The Movie Videos tiles, such as “Trailers & teasers”. Each opens YouTube. Members see the tiles for their language: Telugu tiles for Telugu and English, Hindi tiles for Hindi.',
    columns: [c('title', 'Title'), c('language', 'Language', 'label'), c('url', 'Link'), c('sort_order', 'Position', 'number'), live],
    fields: [{ ...title, max: 80 }, { ...titleTe, max: 80 }, { name: 'title_hi', label: 'Title in Hindi', max: 80 },
      { name: 'language', label: 'Shown to', type: 'select', nullable: true, options: [{ id: 'te', name: 'Telugu and English readers' }, { id: 'hi', name: 'Hindi readers' }], hint: 'Leave empty to show it to everyone.' },
      link('url', 'YouTube link', { hint: 'A youtube.com or youtu.be link, such as a playlist or search.' }), order, active],
  },
  'live-links': {
    title: 'Live TV, news, radio and websites', one: 'link',
    description: 'Discover lists these in groups. Members open them outside ALLU BABA. Only add links the client has confirmed are official. A channel without a link shows “Link coming soon”.',
    columns: [{ key: 'kind', label: 'Type', render: (r) => LIVE_KINDS[r.kind] }, c('group', 'Group'), c('name', 'Name'), c('url', 'Link'), c('language', 'Language'), c('sort_order', 'Position', 'number'), live],
    fields: [{ name: 'kind', label: 'Type', type: 'select', required: true, initial: 'tv', options: Object.entries(LIVE_KINDS).map(([id, name]) => ({ id, name })) },
      { name: 'group', label: 'Group', max: 80, hint: 'Such as “Telugu news”. Items with the same group are shown together.' },
      name, { name: 'description', label: 'Description', max: 300 }, link('url', 'Link', { required: false, nullable: true, hint: 'A full https:// link to the official stream or site. Leave blank until you have one.' }),
      { ...language, required: false, nullable: true, initial: '' }, logo, order, active],
  },
  'youtube-channels': {
    title: 'YouTube channels', one: 'channel', columns: [c('name', 'Name'), c('url', 'Link'), c('is_featured', 'Featured', 'bool'), c('sort_order', 'Position', 'number'), live],
    fields: [name, link('url', 'Channel link', { hint: 'Official channels on youtube.com only.' }), { name: 'description', label: 'Description', type: 'textarea', max: 500 }, order, featured, active],
  },
  'youtube-videos': {
    title: 'YouTube videos', one: 'video', columns: [c('title', 'Title'), c('channel', 'Channel'), c('language', 'Language'), c('availability', 'Availability', 'status'), c('is_featured', 'Featured', 'bool'), live],
    fields: [title, { name: 'channel_id', label: 'Channel', type: 'remote', source: from('youtube-channels'), required: true }, link('url', 'Video link', { hint: 'A youtube.com or youtu.be link.' }), language,
      { name: 'movie_id', label: 'Related movie', type: 'remote', source: from('movies'), nullable: true }, availability, featured, active],
  },
  'tv-channels': {
    title: 'TV channels', one: 'channel', columns: [c('name', 'Name'), c('url', 'Link'), c('language', 'Language'), c('is_featured', 'Featured', 'bool'), c('sort_order', 'Position', 'number'), live],
    fields: [name, link('url', 'Official link'), domains, language, { name: 'description', label: 'Description', type: 'textarea', max: 500 }, order, featured, active],
  },
  'tv-programmes': {
    title: 'TV programmes', one: 'programme', columns: [c('title', 'Title'), c('channel', 'Channel'), c('schedule', 'Schedule'), c('availability', 'Availability', 'status'), live],
    fields: [title, { name: 'channel_id', label: 'Channel', type: 'remote', source: from('tv-channels'), required: true }, link('url', 'Official link'),
      { name: 'schedule', label: 'Schedule', max: 200, hint: 'For example, “Sundays at 6 PM”.' }, availability, featured, active],
  },
  'promo-codes': {
    title: 'Promo codes', one: 'promo code', noDelete: true,
    description: 'Members type a code when they buy a plan. A code can take a percentage or a fixed amount off, and can also set how long the plan lasts, for example ₹1 for 90 days as a trial. The lowest price is ₹1. Each member can use a code once.',
    columns: [c('code', 'Code'), c('description', 'What it gives'), c('percent_off', '% off', 'number'), c('amount_off', 'Amount off', 'money'), c('validity_days', 'Days', 'number'),
      c('plan_key', 'Plan'), c('used', 'Used', 'number'), c('max_uses', 'Limit', 'number'), c('ends_at', 'Ends', 'datetime'), live],
    fields: [{ name: 'code', label: 'Code', required: true, max: 30, hint: 'Letters and numbers, such as DIWALI50. Members can type it in small letters too.' },
      { name: 'description', label: 'What it gives', max: 200, hint: 'Shown to the member, such as "50% off your first month".' },
      { name: 'percent_off', label: 'Percentage off', type: 'number', min: 1, nullable: true, hint: 'Leave empty to use a fixed amount instead.' },
      { name: 'amount_off', label: 'Amount off (₹)', type: 'rupees', min: 1, nullable: true },
      { name: 'validity_days', label: 'Plan lasts (days)', type: 'number', min: 1, nullable: true, hint: 'Leave empty to keep the plan’s own validity.' },
      { name: 'plan_key', label: 'Only for plan', type: 'select', nullable: true, options: [{ id: 'regular', name: 'Regular' }, { id: 'super', name: 'Super' }], hint: 'Leave empty for every plan.' },
      { name: 'max_uses', label: 'How many members can use it', type: 'number', min: 1, nullable: true, hint: 'Leave empty for no limit.' },
      { name: 'starts_at', label: 'Starts', type: 'datetime', nullable: true }, { name: 'ends_at', label: 'Ends', type: 'datetime', nullable: true }, active],
  },
  'subscription-plans': {
    title: 'Plans', one: 'plan', noDelete: true, description: 'Changes apply to new purchases only. Turn a plan off to stop selling it.',
    columns: [c('name', 'Name'), c('price', 'Price', 'money'), c('validity_days', 'Days', 'number'), c('fotd_discount_percent', 'Fan of the Day discount %', 'number'), c('can_hide_club_posts', 'Can hide posts', 'bool'), c('is_active', 'On sale', 'bool')],
    fields: [{ name: 'key', label: 'Plan ID', required: true, max: 30, hint: 'Lowercase letters, numbers and underscores.' }, { ...name, max: 60 }, { ...nameTe, max: 60 },
      { name: 'price', label: 'Price (₹)', type: 'rupees', min: 1, required: true }, { name: 'validity_days', label: 'Validity in days', type: 'number', min: 1, required: true },
      { name: 'benefits', label: 'Benefits', type: 'lines', hint: 'One per line.' }, { name: 'benefits_te', label: 'Benefits in Telugu', type: 'lines', hint: 'One per line.' },
      { name: 'fotd_discount_percent', label: 'Fan of the Day discount (%)', type: 'number', min: 0 },
      { name: 'can_post_in_clubs', label: 'Can post in fan clubs', type: 'checkbox', initial: true },
      { name: 'animated_reactions', label: 'Can use animated reactions', type: 'checkbox', initial: true },
      { name: 'can_hide_club_posts', label: 'Can hide posts in fan clubs (super members)', type: 'checkbox', hint: 'Hidden posts are recorded. The author can appeal and club admins can bring them back.' },
      { name: 'verified_badge', label: 'Verified fan tag next to their name', type: 'checkbox', initial: true },
      { name: 'terms', label: 'Terms, including renewal, cancellation and refunds', type: 'textarea', max: 2000 }, order, { ...active, label: 'On sale', initial: false }],
  },
  'fotd-slots': {
    title: 'Fan of the Day slots', one: 'slot', description: 'Times use your computer’s time zone. The date and time of a booked slot cannot change.',
    columns: [c('slot_date', 'Date', 'date'), c('label', 'Slot'), c('starts_at', 'Starts', 'datetime'), c('ends_at', 'Ends', 'datetime'), c('price', 'Price', 'money'), c('booked', 'Booked', 'bool'), c('is_active', 'Open', 'bool')],
    fields: [{ name: 'slot_date', label: 'Date', type: 'date', required: true }, { name: 'label', label: 'Slot name', required: true, initial: 'Full day', max: 60 },
      { name: 'starts_at', label: 'Starts', type: 'datetime', required: true }, { name: 'ends_at', label: 'Ends', type: 'datetime', required: true },
      { name: 'price', label: 'Price (₹)', type: 'rupees', min: 0, required: true, hint: 'Use 0 for a free slot. Paid slots start at ₹10.' }, { ...active, label: 'Open for booking' }],
  },
  'points-rewards': {
    title: 'Rewards', one: 'reward', noDelete: true, description: 'Movie ticket vouchers are sent by hand by the team after a member asks for one.', columns: [c('name', 'Name'), c('cost', 'AB coins', 'number'), live],
    fields: [name, nameTe, { name: 'description', label: 'Description', type: 'textarea', max: 500 }, { name: 'cost', label: 'Cost in AB coins', type: 'number', min: 1, required: true }, { ...active, initial: false }],
  },
  banners: {
    title: 'Banners', one: 'banner', description: 'Home banners slide by at the top of Home. Login and Book Tickets slide through their pictures (two or more look best). Fan Clubs shows its pictures at the top of the Clubs tab. App logo replaces the ALLU BABA logo.',
    columns: [c('title', 'Title'), c('placement', 'Where', 'label'), c('starts_at', 'Starts', 'datetime'), c('ends_at', 'Ends', 'datetime'), c('sort_order', 'Position', 'number'), live],
    fields: [{ ...title, max: 120 }, { ...titleTe, max: 120 },
      { name: 'placement', label: 'Where it shows', type: 'select', required: true, initial: 'home', options: [{ id: 'home', name: 'Home' }, { id: 'login', name: 'Login (2 or more pictures)' }, { id: 'tickets', name: 'Book Tickets' }, { id: 'clubs', name: 'Fan Clubs' }, { id: 'logo', name: 'App logo (one picture)' }], hint: 'App logo replaces the ALLU BABA logo everywhere. Use a wide picture with a see-through background.' }, link('link_url', 'Link', { required: false, nullable: true, hint: 'A full https:// link.' }), { name: 'media_id', label: 'Image', type: 'media', nullable: true },
      { name: 'starts_at', label: 'Starts', type: 'datetime', nullable: true }, { name: 'ends_at', label: 'Ends', type: 'datetime', nullable: true }, order, { ...active, initial: false }],
  },
  'language-strings': {
    title: 'App text', one: 'text', description: 'Replaces the app’s built-in wording without a new release.',
    columns: [c('language', 'Language'), c('key', 'Key'), c('value', 'Text')],
    fields: [language, { name: 'key', label: 'Key', required: true, max: 80, hint: 'The key used in the app, such as home.title.' }, { name: 'value', label: 'Text', type: 'textarea', required: true, max: 1000 }],
  },
  'legal-pages': {
    title: 'Legal pages', one: 'page', description: 'Have these reviewed before launch. If the terms change, update the terms version in Platform settings too.',
    columns: [c('title', 'Title'), c('slug', 'Page'), c('language', 'Language'), c('updated_at', 'Updated', 'datetime')],
    fields: [{ name: 'slug', label: 'Page', required: true, max: 40, hint: 'The apps use “terms” and “privacy”.' }, language, { ...title, max: 120 }, { name: 'body', label: 'Content', type: 'textarea', rows: 14, required: true, max: 50000 }],
  },
}
