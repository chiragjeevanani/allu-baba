# Admin and member guide

## Admin panel

Sign in with your mobile number and the code sent to your WhatsApp. You only see the sections your role allows. Sessions last up to one day without use.

| Role | What they can do |
|---|---|
| Moderator | Reports, posts and comments, appeals and moderation history |
| Editor | Only the areas chosen for them: news, movies and stars, OTT, or watch and listen |
| Super Admin | Everything |

Club admins aren't staff. They manage their own clubs in the app, using the permissions a Super Admin gives them.

### Every day

Start with **Waiting for you** on the dashboard. Most decisions need a reason, which is saved in the audit log. **Members may see your reasons, so don't include private information.**

- **Reports:** take a report, open its details, then decide. The evidence shows what it said when it was reported. Someone else must decide a report if you sent it or it's about you.
- **Posts and comments:** approve or hide content that's waiting, or restore something hidden by mistake.
- **Appeals:** overturning a decision reverses it. Jobs go back for approval. Moderators can't decide appeals against their own decisions. Suspended members can't sign in to appeal, so they use Help and complaints.
- **Fan clubs:** approving a new club makes its creator an admin with every permission. To change this, open the club's members.
- **Official clubs:** each star can have one, made with **Add an official club**. New members choose the star they're the biggest fan of when they sign up, and join that star's official club. Only stars with an official club appear in that list, so add a club before expecting fans of a new star.
- **Posts hidden by super members:** these show in **Posts and comments** and in **Appeals** like any other decision. Overturning an appeal brings the post back.
- **Jobs:** warnings can be wrong, so read the whole job. Choose **Ask for changes** if it only needs fixing.
- **News:** write summaries in your own words. Editors send them for review, and a Super Admin publishes them. Before importing headlines, record the permission to use that feed. For news written by the team, leave the publisher and link blank. Team news can be up to 5,000 characters, and summaries of outside articles up to 800.
- **OTT:** use **Unconfirmed** unless you have an official source. Only add a title link if it opens that exact title.
- **Posters and photos:** record who owns the image, or the permission to use it. Don't upload images you can't use.

### Payments and refunds

1. A payment is only marked as paid when the gateway confirms it. Never go by a customer's screenshot.
2. Open **Payments** and choose **Needs checking**. The warning explains the problem, such as a wrong amount or a payment that arrived late.
3. If a payment is stuck, choose **Check** to ask the gateway.
4. For a late Fan of the Day payment, move the booking to a free slot, or refund it.
5. Refunds take two steps: request, then approve. **Approving a refund sends real money.** Only full refunds are supported.
6. If a refund's result is unknown, or it stays in **Processing**, check Razorpay first. **Don't send it again from Razorpay's dashboard**, because it may already have gone through.
7. **Mark as checked** only clears the warning. It doesn't change the payment.

### Other tasks

- **AB coins:** members earn them for posting and referrals, up to the daily limits in **Earning rules**. You can't edit an entry. Reverse it, or add an adjustment from the member's AB coins history.
- **Movie ticket vouchers:** when a member uses AB coins on a voucher, it appears in **Redemptions**. Send the voucher yourself, then mark it as sent. If you can't, reject it and the AB coins go back.
- **Watch and listen:** add YouTube shortcuts, such as "Latest trailers", and the free live TV, OTT and FM links. Only add links the client confirms are official and free.
- **Referrals:** families often share Wi-Fi or a phone, so a warning doesn't prove fraud.
- **Deleting an account:** settle its payments first, and check what the law says you must keep. This can't be undone.
- **Roles:** only give people the access they need. The last Super Admin can't be removed.
- **App text:** use the keys in `mobile/src/i18n/strings.js`, such as `auth.title`. Keep values in braces, such as `{name}`.

### Before turning on paid features

Subscriptions, Fan of the Day and AB coins start turned off, except in demo data. Before you turn them on, confirm the prices, benefits, terms, Fan of the Day rules and AB coin values with the product owner. The plan prices included are only placeholders.

Each plan has three switches: **Can post in fan clubs**, **Can use animated reactions** and **Can hide posts in fan clubs**. Only members with a plan that allows it can post in fan clubs. To let everyone post, turn off **club_posting_requires_subscription** in Platform settings.

## Member app and website

On phones, the website looks and works like the app. On computers, the menu is on the left. On the website, press **Open the payment page** to pay, because browsers block pages that open by themselves.

- **Browsing:** no account is needed to read public content. Posting, joining and following need an account.
- **Signing up:** enter your name and gender, choose the star you're the biggest fan of, and optionally add your Instagram and YouTube links. You join that star's official fan club.
- **Language:** English is the default. Choose Telugu when you sign in, or later in **Me > Edit profile**.
- **Posting:** tap **+** on Home. Add up to six photos or one MP4 video. Use # for topics, and choose a movie to add your post to its discussion.
- **Fan clubs:** anyone can read, react and comment. Posting in a fan club needs a membership plan. Members with a plan can also use animated reactions.
- **Super members:** can hide unfair posts in their clubs from the three dots on a post. The person who posted is told and can appeal, and club admins can bring the post back.
- **Watch and listen:** YouTube shortcuts and free live TV, OTT and FM links. They open outside ALLU BABA.
- **AB coins:** earned by posting and inviting friends. Use them for movie ticket vouchers in **Me > AB coins and referrals**. Our team sends the voucher.
- **Safety:** tap the three dots on a post to report it or block the person. You can also report profiles, comments, clubs and jobs.
- **Privacy:** private accounts approve their followers. Posts in a club follow that club's privacy instead.
- **Payments:** pay on the page that opens, then return to the app and wait for it to confirm. If it says the payment is being checked, don't pay again.
- **Appeals:** go to **Settings > Moderation decisions**.
- **Help and complaints:** use this for complaints, copyright, impersonation or corrections. You don't need to sign in.
- **Deleting your account:** go to **Settings > Delete account** and confirm with a WhatsApp code. You can cancel until our team completes it.
