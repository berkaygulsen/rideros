# Rider OS (Expo)

React Native client for [Rider OS](./.docs/PRD.md): group motorcycle rides, voice, and live map. This repo is the mobile app. The Go API lives in a separate repository.

Voice never goes through the API. The client gets a LiveKit join JWT from Go and talks to the SFU directly. LiveKit API secrets do not belong in this app.

## Stack

- Expo SDK 54, TypeScript, Expo Router, development build (`expo-dev-client`)
- i18n: `tr` + `en` from day one
- Auth: Supabase email/password; session in Keychain / Keystore (`expo-secure-store`); Go profile via `POST /v1/users/me`
- Voice: `@livekit/react-native`; Android background mic via a notifee foreground service
- Live map: `react-native-maps`, positions posted by an `expo-location` background task
- Invites: QR with `expo-camera` (scan) and `react-native-qrcode-svg` (show), deep link `rideros://join/{code}`
- Push: `expo-notifications` through Expo's push service

LiveKit needs native WebRTC. **Expo Go cannot run voice.** The rest of a ride — map,
members, SOS — still renders there; only the voice dock is replaced with a note.

## Local setup

```bash
cp .env.example .env
npm install
```

| Env | Purpose |
|---|---|
| `EXPO_PUBLIC_API_URL` | Go API (`http://localhost:8080`) |
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `EXPO_PUBLIC_LIVEKIT_URL` | LiveKit WebSocket (`ws://localhost:7880`) |
| `EXPO_PUBLIC_REVENUECAT_IOS_KEY` / `..._ANDROID_KEY` | RevenueCat public SDK keys. Safe to ship: they read offerings and start a purchase, nothing else. Empty turns the paywall into "coming soon" while every Pro gate still holds. |
| `GOOGLE_MAPS_API_KEY` | Android only: `react-native-maps` renders Google Maps and shows a blank tile grid without it. iOS uses Apple Maps and needs nothing. Read by [`app.config.js`](./app.config.js) at build time, never by the app. |

`.env` is gitignored, so EAS Build never sees it: the values for cloud builds
live in `eas.json` under each profile's `env`. Read them only as static
`process.env.EXPO_PUBLIC_*` expressions (see [`src/lib/env.ts`](./src/lib/env.ts)) —
a dynamic lookup works in development and ships empty in a release build.

On a physical device, `localhost` is the phone itself. Point `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_LIVEKIT_URL` at your machine’s LAN IP — or at the deployed server (`https://api.45-141-150-60.sslip.io`, `wss://lk.45-141-150-60.sslip.io`), which is the only way to test over mobile data. If Go returns `ws://localhost:7880` for the token URL, the app falls back to `EXPO_PUBLIC_LIVEKIT_URL`.

### Auth notes

- Use a real Supabase project URL and anon key in `.env` (placeholders will not sign in).
- In the Supabase dashboard, turn **Confirm email** off for local/dev. If it stays on, sign-up will not return a session — the app shows “check your email” instead.
- The Go API must point `SUPABASE_URL` at the same project (it verifies ES256 tokens via JWKS), or `/v1/users/me` returns `401`.

### Running a ride (development build)

API, LiveKit, and your profile must be up (`docker compose` / `make run` in the Go repo). Then:

```bash
npx expo run:ios
# or
npx expo run:android
```

That compiles a native dev client once. After that, `npx expo start` reloads JS. Use two
devices (or simulator + phone): one creates a ride and starts it, the other joins with the
six-character code or by scanning the QR.

A live ride is one screen: the map with everyone on it, the voice dock, and SOS.

- **Voice** connects on its own once the ride is live. VAD (open mic) is the default;
  push-to-talk is an optional mode. Mute and active speakers are on the same dock.
- **Background voice.** Before connecting the app asks for microphone, Bluetooth and
  notification permission, starts the native audio session, and on Android starts a
  `microphone|location` foreground service. Without it Android 14+ cuts the mic and the GPS
  when the screen locks. The manifest side is
  [`plugins/withVoiceForegroundService.js`](./plugins/withVoiceForegroundService.js);
  `npm run check:native` guards it.
- **Position** is posted by an `expo-location` background task, not by the screen, so it
  keeps flowing with the phone locked in a tank bag. The ride socket is receive-only.
  "Battery saver" is the default cadence; "High accuracy" is for a rider on a charger.
- **SOS** takes a one-second hold — a rider in gloves cannot hit a confirm dialog, and a
  bump in a bag must not alert twenty people. With no fix of its own the server falls back
  to the rider's last known position.
- **Reconnect.** Short drops are handled inside LiveKit. If the SDK gives up (long tunnel),
  the app fetches a fresh token and reconnects with backoff while the audio session and
  foreground service stay up. The ride socket reconnects the same way, and stops for good
  once the server says the ride ended.

Still to verify on real devices: lock screen on Android 14+ and iOS, Cardo/Sena routing
(POC 2–4), and a full two-hour ride (POC 7).

Not in this slice: Bluetooth device picker, offline maps, route planner.

## Brand assets

`assets/brand/*.svg` is the source of truth; every PNG under `assets/` is generated.

The mark was vectorised with potrace from the approved concept art kept at
`assets/brand/source-concept.png`, then recoloured and centred. The path needs
`fill-rule="evenodd"`: without it the visor stops being a hole and fills in.

```bash
npm run brand     # re-render icons, splash and favicon from the SVGs
```

The iOS icon is flattened (App Store Connect rejects icons with an alpha
channel); the Android layers keep transparency and stay inside the 66% safe zone.

## Shipping a build

```bash
eas build --platform ios --profile production
eas submit --platform ios --latest
```

Apple ID login through fastlane is broken (its session endpoint 404s), so
authenticate with an App Store Connect API key instead. Point EAS at the key
with `EXPO_ASC_API_KEY_PATH`, `EXPO_ASC_KEY_ID` and `EXPO_ASC_ISSUER_ID` for
builds; for submits either run interactively once (EAS stores the key) or add
`ascApiKeyPath`/`ascApiKeyId`/`ascApiKeyIssuerId` to the submit profile. Keep
the `.p8` outside the repo. The app's App Store Connect id and team live in
`eas.json`, so submits can run non-interactively.

## Checks

```bash
npm run typecheck
npm test                         # pure helpers, node --test, no framework
npm run lint
npm run check:native             # Android mic/location FGS + iOS permissions/privacy manifest
npm run sync-docs                # copy product docs from ../road-crew-API/.docs
```

CI (`.github/workflows/ci.yml`) runs all of the above plus iOS/Android JS bundling. API errors are handled by `error.reason` (see [`src/lib/ride-errors.ts`](./src/lib/ride-errors.ts)), never by message text.

## Rider Pro

Free is everything a group ride needs and stays that way: group voice, the live map,
SOS, creating and joining rides, and the last 30 days of history. Pro only opens things
the organiser feels, never anything mid-ride:

| | Free | Pro |
|---|---|---|
| Keep a club | – | ✓ |
| Riders per ride | 6 | 20 |
| History | 30 days | all of it |
| Riding totals, GPX export | – | ✓ |
| Recurring rides | – | ✓ |

Ride capacity follows the **owner's** plan, so nobody ever pays for their own seat.

Purchases go through RevenueCat (`react-native-purchases`). The app user id handed to
RevenueCat is our own user id, which is what lets the store webhook credit the right
rider. Nothing in the app decides what is unlocked — [`src/lib/billing.ts`](./src/lib/billing.ts)
buys, then calls `POST /v1/billing/sync` and re-reads the profile, because every gate is
enforced server-side.

With no RevenueCat keys the paywall says "coming soon" and the gates still hold; plans
are granted by hand. That is how the field test runs.

## Deep links

`rideros://join/{code}` works today. The https form,
`https://rideros.com.tr/join/{code}`, is declared in `app.json`
(`ios.associatedDomains`, `android.intentFilters`) but only opens the app once the site
serves the matching `.well-known/apple-app-site-association` and `assetlinks.json`. Until
then it opens the web invite page, which still shows the ride and the code.

## Current phase

Faz 3–7 done: ride create/join/lobby, live map, SOS, ride history, invites by QR and deep
link, push. What is left is Faz 8 — field polish — and the POC 2–7 device tests.

Product contract: [`.docs/DEV_PLAN_FRONTEND.md`](./.docs/DEV_PLAN_FRONTEND.md), [`.docs/API.md`](./.docs/API.md).
