# ALLU BABA

A platform for cinema fans, in English and Telugu, with Hindi to follow. English is the default. All apps share one backend and database.

| Folder | What it is |
|---|---|
| `backend/` | API: Express 5 and MongoDB. Everything is under `/api/v1`. |
| `frontend/` | Vite and React. The website for members is in `src/module/user/`, and the admin panel is in `src/module/admin/`. |
| `mobile/` | Android app: React Native CLI (no Expo), in English and Telugu. |
| `docs/` | [Architecture and ER diagram](docs/ARCHITECTURE.md), [deployment, backup and restore](docs/DEPLOYMENT.md), [admin and member guide](docs/GUIDE.md), [acceptance status](docs/ACCEPTANCE.md), `openapi.json` |

## Run it locally

You need Node 22.11 or later. The Android app also needs JDK 17 and the Android SDK. You don't need to install MongoDB: `npm run db:dev` runs a local copy.

Run each block in its own terminal, starting from the project folder.

**1. Database** (keep it running)

```sh
cd backend
npm install
npm run setup      # creates .env with new secrets. It never overwrites an existing one.
npm run db:dev
```

**2. API** (keep it running)

```sh
cd backend
npm run seed:demo  # optional: adds fictional demo data
npm run dev
```

The API runs at http://localhost:4000, with its documentation at http://localhost:4000/docs.

**3. Website and admin panel**

```sh
cd frontend
npm install
npm run dev
```

- Website: http://localhost:5173
- Admin panel: http://localhost:5173/admin

The website uses a few files from `mobile/src`, so keep both folders. You don't need to run `npm install` in `mobile/` to run the website.

**4. Android app**

Connect a phone with USB debugging turned on, or start an emulator.

```sh
cd mobile
npm install
npm start          # keep it running
```

In another terminal:

```sh
cd mobile
npm run reverse    # lets the phone reach the API. Run it again each time you reconnect the phone.
npm run android
```

Use these npm commands rather than `npx react-native`. If a Windows terminal opens in `d:\` instead of `D:\`, Metro fails with "Failed to get the SHA-1". The npm commands avoid this.

## Demo accounts

These only work in development, after `npm run seed:demo`. The sign-in code is always `123456`. Nothing is sent on WhatsApp.

| Number | Account |
|---|---|
| 90000 00001 | Super Admin |
| 90000 00002 | Moderator |
| 90000 00003 | Editor |
| 90000 00011 | Fan (Asha), with a super membership |
| 90000 00012 | Fan (Kiran), with no membership |

The demo's live TV, OTT and FM links point to example.com. Replace them with the real links from the client in **Watch and listen** in the admin panel.

To make someone the first Super Admin without demo data, run `npm run grant-admin -- +919876543210` in `backend/`.

## Tests

| Command | Folder | What it checks |
|---|---|---|
| `npm test` | `backend/` | The acceptance tests, on a new temporary MongoDB |
| `npm run lint` and `npm run build` | `frontend/` | Code problems, and that the website and admin panel build |
| `npm test` | `mobile/` | That all text exists in English and Telugu |
| `npm run test:live` | `mobile/` | Opens the app's screens with demo data from your local API |
| `npm run bundle:check` | `mobile/` | That the app's code can be bundled |

`test:live` requests one sign-in code each time. The API allows 5 an hour for each number, so you can run it about 5 times an hour.
