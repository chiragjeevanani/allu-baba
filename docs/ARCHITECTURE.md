# Architecture

```mermaid
flowchart LR
  Android[Android app] --> API
  Admin[Admin panel] --> API
  Web[Website] --> API
  API[Express API /api/v1] --> DB[(MongoDB)]
  API --> Files[Local files or S3]
  API --> WhatsApp[WhatsApp Cloud API]
  API --> Razorpay[Razorpay Payment Links]
  Razorpay -- signed webhook --> API
  API --> FCM[Firebase Cloud Messaging]
```

Each outside service has its own adapter in `backend/src/providers/`, so changing a provider doesn't affect the features that use it.

## Keeping the website and app the same

On phones, the website should look exactly like the app. The website is plain React and doesn't use `react-native-web`.

- **Shared files:** the website imports its text, colours and pop-up logic from the app (`i18n/strings.js`, `theme.js` and `lib/alert.js` in `mobile/src`). **Don't use React Native in these files**, or the website won't build. Website-only text is in `module/user/i18n/strings.js`.
- **Everything else must be changed in both places.** Most website files match one in the app:

  | App (`mobile/src`) | Website (`frontend/src/module/user`) |
  |---|---|
  | `components/ui.js`, `PostCard.js`, `PagedList.js` and `DialogHost.js` | The same names in `components/`, ending in `.jsx` |
  | `components/bars.js` and `navigation/index.js` | `layouts/UserLayout.jsx` and `routes/UserRoutes.jsx` |
  | `screens/*Screens.js` | `pages/*Pages.jsx` |
  | `StyleSheet` sizes | `styles/user.css`, above the **DESKTOP** heading |

- **Desktop styles** go below the **DESKTOP** heading in `user.css`. They start at 1000px, so they can't change the phone view.
- The app draws its own top bar, tab bar, switches and pop-ups. Don't go back to Android's versions, because a browser can't copy them exactly.
- **Design ("First Day First Show"):** a dark theatre background, marigold for actions, and poster red only for celebrations such as Fan of the Day. The colours are in `mobile/src/theme.js`. Things you can book, join or claim use the ticket stub (`Ticket` in `ui.js`). Missing pictures become coloured posters with the title (`Art` and `Poster`).
- **Fonts:** headings use Anybody, or Anek Telugu when the text has Telugu letters. Both are fixed-weight TTF files in `mobile/src/assets/fonts`, which the website also loads. Android loads its copies from `android/app/src/main/assets/fonts`. Body text uses Roboto and Noto Sans Telugu, Android's usual fonts, so phones that use other fonts will look slightly different.
- The website and admin panel are separate downloads. Links between them must reload the page.

## Where the main rules are

| Rule | Where |
|---|---|
| Who can see a post (club privacy, private accounts, blocks) | `VISIBLE` in `modules/social.js`. Feeds, profiles, comments, reactions, saves and reports all use it. |
| Who can use an endpoint | `auth` or `permission` on every route in `lib/route.js`. The API docs are generated from the same settings. |
| What each staff role can do | `lib/permissions.js` |
| Payment changes | Everything goes through `applyEvent()` in `modules/payments.js`, except when a refund is completed straight away. |
| One booking per slot | The `fotd_one_booking_per_slot` database index, plus row locks |
| Points and audit records can't be edited | Database triggers. Corrections are new, opposite entries. |
| Outgoing links | Admin-managed links must be https on an approved domain. Most are checked when saved, and ticket, OTT and TV links are checked again when shown. |
| Who can post in fan clubs, use animated reactions and hide club posts | Plan switches, read by `currentSubscription()` in `modules/payments.js`. Posting is checked in `modules/social.js`, and hiding in `modules/clubs.js`. |
| One official club per star | The `fan_clubs_one_official` database index. Signing up joins the chosen star's club (`joinFanClub` in `modules/users.js`). |
| Hidden posts can be appealed and restored | Super members' hides are `super_hide` entries in `moderation_actions`, so appeals and club admins can reverse them. |

## Security

- **Sign-in codes:** only a keyed hash is stored. Codes expire after 5 minutes and allow 5 tries. There's a 60-second wait between codes, plus hourly and daily limits. Limits hold even when requests arrive at the same time.
- **Sessions:** access tokens last 15 minutes. Refresh tokens change each time they're used, and reusing an old one ends the session. Every request checks the session, account status and roles, so suspensions and role changes apply immediately.
- **Where tokens are kept:** Android uses the Keystore. Browsers use an `HttpOnly`, `SameSite=Strict` cookie.
- **Staff access:** only sessions created by signing in to the admin panel can use staff features.
- **Uploads:** files are checked by their content. Images are re-saved, which removes location data. Post media uses signed links that expire within two hours. Anyone who has a link can open it until then.
- **Mock services:** sign-in codes and payments can only be mocked when `NODE_ENV` is exactly `development` or `test`. Anything else counts as production.

## Good to know

- Rate limits (except the sign-in code limits, which use the database) are kept in each server's memory. **With more than one API server, use a shared store such as Redis.**
- The scheduler runs inside the API every 30 seconds. Its tasks are safe to repeat. Whether a plan, placement or job is active depends on the current time, so nothing stays open if the scheduler stops.
- Job warnings and news duplicate checks use fixed rules, not AI. They never make decisions.
- Uploads aren't scanned for viruses. Videos aren't compressed, and their contents are only checked by file type.

## ER diagram

This shows the main collections and links. `backend/src/db/setup.js` has every index, including the unique ones that keep the rules below, and the reference data. Each document's UUID is both `_id` and `id`. `points_ledger` and `audit_logs` are append-only: the data layer refuses to change or delete their entries. To keep one report queue, `reports` also covers the suggested `job_reports` table.

```mermaid
erDiagram
  users ||--|| user_profiles : has
  celebrities ||--o{ user_profiles : "is the biggest star of"
  celebrities ||--o| fan_clubs : "has an official"
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  users ||--o{ user_sessions : opens
  users ||--o{ account_deletion_requests : makes
  users ||--o{ media_assets : uploads
  users ||--o{ user_favourites : chooses
  users ||--o{ user_job_interests : chooses
  celebrities ||--o{ user_favourites : "is followed"
  movies ||--o{ user_favourites : "is followed"
  genres ||--o{ user_favourites : "is chosen"
  movies ||--o{ movie_genres : has
  genres ||--o{ movie_genres : groups
  movies ||--o{ movie_cast : has
  celebrities ||--o{ movie_cast : "appears in"

  users ||--o{ posts : writes
  fan_clubs ||--o{ posts : contains
  movies ||--o{ posts : "is discussed in"
  celebrities ||--o{ posts : "is discussed in"
  posts ||--o{ post_media : has
  media_assets ||--o| post_media : "is used in"
  posts ||--o{ post_hashtags : has
  posts ||--o{ comments : has
  comments ||--o{ comments : "has replies"
  posts ||--o{ reactions : gets
  comments ||--o{ reactions : gets
  posts ||--o{ saved_posts : "is saved"
  users ||--o{ follows : follows
  users ||--o{ blocks : blocks

  users ||--o{ fan_clubs : requests
  fan_clubs ||--o{ fan_club_members : has
  users ||--o{ fan_club_members : joins
  fan_clubs ||--o{ club_admin_requests : receives

  users ||--o{ reports : sends
  reports ||--o{ moderation_actions : "leads to"
  moderation_actions ||--o| appeals : "can have"
  users ||--o{ grievances : "can send"

  users ||--o{ payments : makes
  payments ||--o{ payment_events : receives
  payments ||--o| refunds : "can have"
  subscription_plans ||--o{ subscriptions : sells
  payments ||--o| subscriptions : "pays for"
  fan_of_day_slots ||--o{ fan_of_day_bookings : "is booked by"
  payments ||--o| fan_of_day_bookings : "pays for"
  users ||--o{ fan_of_day_bookings : books

  movies ||--o{ movie_ticket_links : has
  ticket_providers ||--o{ movie_ticket_links : provides
  ott_platforms ||--o{ ott_releases : streams
  movies ||--o{ ott_releases : "is linked to"
  ott_releases ||--o{ ott_release_sources : "is confirmed by"
  job_categories ||--o{ jobs : groups
  job_categories ||--o{ user_job_interests : "is chosen"
  users ||--o{ jobs : submits
  news_sources ||--o{ news_articles : publishes
  news_articles ||--o{ news_review_history : records
  youtube_channels ||--o{ youtube_videos : has
  movies ||--o{ youtube_videos : "is linked to"
  tv_channels ||--o{ tv_programmes : has
  youtube_shortcuts
  live_links

  users ||--o{ points_ledger : earns
  points_rules ||--o{ points_ledger : awards
  points_ledger ||--o| points_redemptions : "pays for"
  points_rewards ||--o{ points_redemptions : "is requested"
  users ||--o{ referrals : "invites or joins"
  users ||--o{ notifications : receives
  users ||--o{ notification_preferences : sets
  user_sessions ||--o{ device_tokens : registers
```

Some tables aren't linked to others, or are left out to keep the diagram readable: `otp_challenges` (no links), `audit_logs` (keeps the person's ID even after their account is removed), `app_settings`, `banners`, `languages`, `language_strings`, `legal_pages` and `locks` (used to serialise requests that must not run at the same time).
