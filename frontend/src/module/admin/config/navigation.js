import { Banknote, Bell, Briefcase, Clapperboard, Coins, Flag, LayoutDashboard, Newspaper, ScrollText, Settings, Ticket, Trophy, Tv, TvMinimalPlay, Users, UsersRound } from 'lucide-react'

/**
 * The menu only shows what the person may use. This is for convenience, not security:
 * the API checks every request itself. Items sharing a section appear as tabs on its pages.
 */
export const SECTIONS = [
  { title: 'Dashboard', icon: LayoutDashboard, items: [{ path: '', label: 'Dashboard', permission: 'dashboard' }] },
  { title: 'Reports', icon: Flag, items: [
    { path: 'reports', label: 'Reports', permission: 'reports' },
    { path: 'content', label: 'Posts and comments', permission: 'content' },
    { path: 'appeals', label: 'Appeals', permission: 'reports' },
    { path: 'moderation-history', label: 'History', permission: 'reports' },
    { path: 'grievances', label: 'Grievances and takedowns', permission: 'grievances' },
  ] },
  { title: 'Members', icon: Users, items: [
    { path: 'users', label: 'Members', permission: 'users' },
    { path: 'deletions', label: 'Deletion requests', permission: 'users' },
    { path: 'designations', label: 'Designations', permission: 'settings', resource: true },
  ] },
  { title: 'Fan clubs', icon: UsersRound, items: [
    { path: 'clubs', label: 'Clubs', permission: 'clubs' },
    { path: 'club-admin-requests', label: 'Admin requests', permission: 'clubs' },
    { path: 'club-categories', label: 'Categories', permission: 'clubs', resource: true },
  ] },
  { title: 'Fan of the Day', icon: Trophy, items: [
    { path: 'fotd-bookings', label: 'Bookings', permission: 'payments' },
    { path: 'fotd-slots', label: 'Slots and prices', permission: 'payments', resource: true },
  ] },
  { title: 'Movies and stars', icon: Clapperboard, items: [
    { path: 'movies', label: 'Movies', permission: 'movies', resource: true },
    { path: 'celebrities', label: 'Celebrities', permission: 'movies', resource: true },
    { path: 'genres', label: 'Genres', permission: 'movies', resource: true },
  ] },
  { title: 'Ticket Hub', icon: Ticket, items: [
    { path: 'ticket-links', label: 'Booking links', permission: 'tickets', resource: true },
    { path: 'ticket-providers', label: 'Providers', permission: 'tickets', resource: true },
  ] },
  { title: 'OTT Hub', icon: TvMinimalPlay, items: [
    { path: 'ott-releases', label: 'Releases', permission: 'ott', resource: true },
    { path: 'ott-platforms', label: 'Platforms', permission: 'ott', resource: true },
  ] },
  { title: 'Film jobs', icon: Briefcase, items: [
    { path: 'jobs', label: 'Jobs', permission: 'jobs' },
    { path: 'job-categories', label: 'Categories', permission: 'jobs', resource: true },
  ] },
  { title: 'Cinema news', icon: Newspaper, items: [
    { path: 'news', label: 'News', permission: 'news' },
    { path: 'news-sources', label: 'Approved sources', permission: 'news', resource: true },
  ] },
  { title: 'Watch and listen', icon: Tv, items: [
    { path: 'youtube-shortcuts', label: 'YouTube shortcuts', permission: 'discovery', resource: true },
    { path: 'live-links', label: 'Live TV, OTT and FM', permission: 'discovery', resource: true },
    { path: 'youtube-videos', label: 'YouTube videos', permission: 'discovery', resource: true },
    { path: 'youtube-channels', label: 'YouTube channels', permission: 'discovery', resource: true },
    { path: 'tv-channels', label: 'TV channels', permission: 'discovery', resource: true },
    { path: 'tv-programmes', label: 'TV programmes', permission: 'discovery', resource: true },
  ] },
  { title: 'Payments', icon: Banknote, items: [
    { path: 'payments', label: 'Payments', permission: 'payments' },
    { path: 'refunds', label: 'Refunds', permission: 'payments' },
    { path: 'subscriptions', label: 'Subscriptions', permission: 'payments' },
    { path: 'subscription-plans', label: 'Plans', permission: 'payments', resource: true },
    { path: 'promo-codes', label: 'Promo codes', permission: 'payments', resource: true },
    { path: 'payment-events', label: 'Gateway events', permission: 'payments' },
  ] },
  { title: 'AB coins and referrals', icon: Coins, items: [
    { path: 'points-ledger', label: 'Ledger', permission: 'points' },
    { path: 'referrals', label: 'Referrals', permission: 'points' },
    { path: 'redemptions', label: 'Redemptions', permission: 'points' },
    { path: 'points-rules', label: 'Earning rules', permission: 'points' },
    { path: 'points-rewards', label: 'Rewards', permission: 'points', resource: true },
  ] },
  { title: 'Announcements', icon: Bell, items: [
    { path: 'announcements', label: 'Send an announcement', permission: 'settings' },
    { path: 'banners', label: 'Banners', permission: 'settings', resource: true },
  ] },
  { title: 'Settings', icon: Settings, items: [
    { path: 'settings', label: 'Platform settings', permission: 'settings' },
    { path: 'language-strings', label: 'App text', permission: 'settings', resource: true },
    { path: 'legal-pages', label: 'Legal pages', permission: 'settings', resource: true },
  ] },
  { title: 'Audit log', icon: ScrollText, items: [{ path: 'audit-log', label: 'Audit log', permission: 'audit' }] },
]

export const ITEMS = SECTIONS.flatMap((s) => s.items)
