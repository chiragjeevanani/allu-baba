# Acceptance status

Based on section 22 of the MVP Developer Handover.

**Tested** means automated backend tests passed on a real MongoDB replica set, using mock WhatsApp and payment services. It doesn't mean the feature was tested on a phone.

| # | Requirement | Status |
|---|---|---|
| 1 | WhatsApp sign-in codes | Tested: checking codes, expiry, waiting times, limits and guesses sent at the same time. **Not tested:** real WhatsApp delivery. |
| 2 | Profiles and favourites | Tested |
| 3 | Posts and social features | Tested, including private accounts and blocking |
| 4 | Club privacy enforced by the backend | Tested for posts, comments, feeds, trending topics, saved posts and member lists |
| 5 | Club admins limited to their own clubs | Tested |
| 6 | Super Admin approvals | Tested for approving jobs, clubs, club admins and news. Rejections are built, but don't all have tests. |
| 7 | One Fan of the Day booking per slot | Tested: 12 members booked at the same time, and only one succeeded |
| 8 | Payments confirmed by the gateway | Tested with signed mock events, including repeats, wrong amounts and late payments. **Not tested:** Razorpay. |
| 9 | Subscriptions match on every platform | Tested through the API with Android and web sessions. Buying a plan hasn't been tried in the app or on the website. |
| 10 | AB coins (points) and referrals | Tested, including spending AB coins at the same time and fraud checks |
| 11 | Authorized ticket, YouTube and TV links | Tested, including lookalike web addresses |
| 12 | OTT search, filters, statuses and links | Tested |
| 13 | News sources and links | Tested. **Not tested:** importing a real feed. |
| 14 | Notifications | Some in-app notifications, preferences and Telugu text are tested. **Not tested:** push notifications, and some event types. |
| 15 | Reports and moderation history | Tested |
| 16 | Backups, security and production checks | **Not done.** The backup steps are written but haven't been tested. Local basic checks pass. There has been no outside security test or production check. |

## Client meeting, 30 November 2026

| Requirement | Status |
|---|---|
| Sign-up with name, phone, gender, the star you're the biggest fan of, and optional Instagram and YouTube links | Tested |
| Members join their star's official fan club. One official club per star, made by admins. | Tested |
| Only members with a plan can post in fan clubs. Animated reactions are for members. | Tested |
| Super members can hide club posts. The author can appeal, and club admins can restore them. | Tested |
| News written by the team, with no outside source | Tested |
| YouTube shortcuts, and free live TV, OTT and FM links | Tested. **The live links are placeholders until the client sends the real ones.** |
| AB coins for posting and referrals, used for movie ticket vouchers that the team sends | Built on the existing points system, which is tested. Vouchers are sent by hand. |
| English first, Telugu kept, Hindi next | English is the default. **Hindi text isn't written yet.** |

## App checks

| Check | Result |
|---|---|
| Admin panel in Chrome, with demo data | All 43 pages opened with no errors. Editing a movie worked, and the jobs page fit a phone screen. |
| Admin panel buttons | Most actions, **including Delete**, haven't been clicked in a browser. |
| Website compared with the app, at 412px wide, after the redesign | 46 of 61 screens had no detectable differences, and the rest differed by 0.25% of pixels or less. The known causes are the poster pictures being scaled slightly differently, the test tool starting the comment box at two lines, and each side correctly marking a different device as "This device". **The app ran in a browser for this test, using the same fonts and icon drawings. It hasn't been compared on a real Android phone.** Photos, videos, banners, sign-up and most Telugu screens weren't compared. |
| Website features, in Chrome | Passed: signing in and returning to the same page, staying signed in, secure cookies, unsafe sign-in links, the Back button, pop-ups, OTT filters, changing language and unknown pages. **Posting, uploading, buying and deleting haven't been tried.** Safari, Firefox and real phones haven't been tested. |
| Website layout | 24 pages loaded without errors, and none scrolled sideways at 8 widths from 320px to 1920px. |
| Android app screens, with demo data | The main screens opened with no errors, as a guest and as a member. This ran on a computer with stand-ins for phone features. **It hasn't been run on a phone or emulator.** |
| Android app text | All text exists in both languages. **A fluent Telugu speaker still needs to check the Telugu.** |

**Still to test on a real phone:** typing, scrolling, photos and videos, secure storage, opening links, payments, notifications, screen readers and speed. Include a budget phone with 3–4 GB of memory.

## Not built or limited

- The website doesn't have server-side rendering, so search engines may not read every page, and shared links don't show a preview. It also doesn't send push notifications.
- There is no AI. Job warnings and news duplicate checks use fixed rules.
- Uploads aren't scanned for viruses. Videos aren't compressed, there are no small thumbnails, and no CDN is set up.
- Videos open on YouTube, not inside the app. Links that stop working are hidden by an admin, not automatically.
- Plans don't renew automatically, and partial refunds aren't supported.
- Referral links don't exist yet. Members share a code instead.
- Sharing a post sends its text, not a link to the post.
- Staging and production servers, monitoring alerts and a tested backup still need to be set up.

## Decisions for the product owner

| Decision | What it does now |
|---|---|
| WhatsApp provider and any backup channel | WhatsApp Cloud API, with no backup channel |
| Payment gateway | Razorpay Payment Links |
| Plan prices, benefits and terms | Not on sale, with placeholder prices |
| Fan of the Day rules and prices | Turned off. Payment holds last 20 minutes, and members can cancel up to 48 hours before. |
| Points and referral values | Turned off |
| Who can post jobs | Any member, and a Super Admin approves each one. This can be turned off. |
| Sources for news, YouTube and TV | None added |
| Live TV, OTT and FM links | Demo placeholders only. The client will send the real links. |
| Which plans can post in clubs, use animated reactions or hide club posts | Every plan can post and use animated reactions. Only the super plan can hide posts, up to 20 a day. |
| OTT platforms and ticket providers | The PDF's examples are added. Check their domains before launch. |
| Moderation, appeals and daily review | Blocked words send posts to review, but no words are set yet. Each decision can be appealed once. |
| Upload limits and storage | Images 8 MB, videos 50 MB, stored on the server. S3 is supported. |
| Terms, privacy policy and complaints contact | Placeholders. **A lawyer must review them before launch**, including against India's data protection rules. |
