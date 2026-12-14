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

Not in this slice: Bluetooth device picker, route planner.

### Offline: what actually happens with no signal

**There are no offline map tiles and there cannot be with what is installed.**
`react-native-maps` renders Apple Maps on iOS and Google Maps on Android. Apple's SDK
has no tile export at all, and Google's offline areas belong to the Google Maps app
rather than to an embedded `MapView`. In a valley on the D915 the map rectangle may be
blank, and no code in this repo changes that. Anything claiming otherwise in a store
listing would be a lie.

What does work, in [`src/lib/offline.ts`](./src/lib/offline.ts) and
[`src/lib/offline-store.ts`](./src/lib/offline-store.ts):

- the rider's own trace, the hazard pins and the segment lines are kept on the phone and
  drawn over whatever the map manages to show — a line and dots in the right relative
  places still answer "did I pass that junction?";
- nothing crashes: every read is guarded and a corrupt cache reads as "nothing cached";
- position fixes that got no reply at all are queued (bounded, oldest dropped, stale ones
  discarded) and sent when the signal comes back.

The upgrade to real offline tiles is a phase of its own, marked `ponytail:` in
`src/lib/offline.ts`: replace `react-native-maps` with
`@maplibre/maplibre-react-native` and serve vector tiles, roughly 40–80 MB per Turkish
province at zoom 14. That is a new native module (**dev client rebuild required**), a
tile host or a licence, a download manager with resume, and a storage budget screen.

No native module was added in this phase, so the existing dev client still works.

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

## Garage

Every rider's own bikes, at `app/(app)/garage`. A bike carries its make, model,
year, an optional plate (a bike in transfer or off the road has none), the
odometer and a photo. One bike is **active** and that is the one a finished
ride writes its kilometres to — the rider never types a number, which is the
whole point of the feature.

Reminders fall due on two axes and a row may carry both, whichever arrives
first: **kilometres** (chain 500, oil 5.000, tyres 15.000 by default, all of
them editable, plus anything the rider adds) and **dates** — muayene, trafik
sigortası, kasko and MTV, the ones that cost a fine rather than a part. The
server checks the thresholds on its own hourly loop and pushes through the
existing `/v1/notifications` plumbing, because a due date does not wait for
the app to be opened. A bike standing longer than its own window (20 days by
default) earns the battery-and-tyre warning.

Money is kept in kuruş, never in a float, and every service can carry an
invoice photo. **Motor Karnesi** renders the whole book — kilometres, service
history and yearly totals — into a PDF with `expo-print` and hands it to the
share sheet, which is what a second-hand buyer asks for.

> **`expo-print` is a new native module.** A dev client built before this
> lands does not contain it and the logbook screen will fail at the share
> step. Rebuild with `npx expo run:ios` / `npx expo run:android` once.

## Road intelligence

What is on the road ahead, and how long anyone should believe it. A hazard —
speed trap, police, crash, spilled oil, gravel, roadworks, a pothole, an
animal — goes on the map with one tap on a glove-sized target, and comes off
it again on its own: every kind carries its own lifetime (a speed trap four
hours, roadworks a week, an animal half an hour), riders who pass are asked
"is it still there?", a yes buys it another full life and two noes take it
down. Fixed camera gantries and chronic black spots are a permanent layer with
no clock, kept honest by the same votes. A pin reported heading north is never
shown to a rider heading south.

Warnings are **spoken**, once each, a kilometre to a kilometre and a half out,
from the background location task — so they arrive with the screen off and the
phone locked, which is where a phone in a tank bag spends a ride. The helmet
has an order of precedence: the group channel first, then hazards, then
weather, then fuel, then navigation. A warning that arrives while someone is
talking waits for the gap, and one that waits too long is dropped rather than
spoken late — "gravel in one kilometre" over the gravel is worse than silence.
Volume follows road speed and so does brevity: "one kilometre to a speed trap"
at 60, just "radar" at 140.

Weather comes from [Open-Meteo](https://open-meteo.com), which needs no API
key, for the rider's position and a point up the road along their heading.
Fuel range is arithmetic on three figures the rider gives the garage once —
tank, consumption, and the odometer at the last fill — and rides along on the
location fix, so a group learns whose tank is lowest without asking twenty
phones. **Glove mode** (Settings) enlarges the targets and adds a hold-to-open
lock against the phantom touches a wet capacitive screen invents.

> **`expo-speech` is a new native module.** A dev client built before this
> lands does not contain it: warnings stay silent (the on-screen banner still
> works). Rebuild with `npx expo run:ios` / `npx expo run:android` once.

Reporting a hazard from a headset's media button is **not implemented** — no
Expo or React Native API delivers remote media-key events, so it needs a
native module of its own. The pad and the voice cover the same ground today.

## Telemetry and safety

**There is no lean angle, and there will not be one.** It was built, shipped
and then removed on purpose. What gets measured gets chased: a HUD that tells
a rider they reached 38 degrees is an instruction to find 40 next weekend, on
the same public road. The calibration ritual went with it — the two-second
"hold it straight" existed only to make the angle honest, and there is no
longer an angle to be honest about. This is the same rule the segment boards
follow (they rank smoothness and structurally refuse to record a time) and the
same rule the shareable card follows (no speed, no ranking). Do not add it
back.

What stays is the feedback that keeps a rider alive rather than egging them
on: crash detection, the graduated SOS, the black box, and the smoothness
score in `src/lib/score.ts`, which counts harsh braking and harsh throttle —
things a rider should want *fewer* of.

Crash detection needs three signals in order — an impact, then stillness, then
a speed of nothing — plus a gate that the bike was moving beforehand
(`src/lib/crash.ts`). Any two of them happen on every ride. Sensitivity is a
setting (city / off road / closed circuit) because the same 4 g is a disaster
in traffic and a Tuesday on gravel. The countdown that follows is 10 s ask,
30 s group, 60 s emergency contact, with one fist-sized **BEN İYİYİM** that
never moves; the server's own ladder then keeps climbing (ride → clubs →
contacts, a minute a rung) for the rider whose phone nobody will touch again.

The **Emergency Card** (blood group, allergies, medication) lives in the
phone's keychain and never crosses the network — it is health data, and the
only moment it matters is somebody standing over the rider with the rider's own
phone. Opening it from the *lock screen* is **not implemented**: that needs an
iOS Lock Screen widget or an Android quick-settings tile, both native. A crash
brings the app to the front and the card is one large button away.

The screen turns itself off below 15% battery, and after ninety minutes lit as
a proxy for heat — no Expo surface exposes a thermal reading, so the ceiling is
marked with a `ponytail:` comment in `src/lib/telemetry.ts`. Measuring, spoken
warnings and crash detection all carry on behind the black screen.

> **`expo-sensors` and `expo-battery` are new native modules.** A dev client
> built before this lands does not contain them: there is no crash detection
> and no cooling mode (everything else works). Rebuild with
> `npx expo run:ios` / `npx expo run:android` once.

## Community and the shareable card

Respect is behaviour, not distance: answering an SOS, a hazard pin somebody
else confirmed, service done before it fell due, a smooth ride, riding with a
new rider, closing the door for a group, and a friend you brought who actually
rode. Every point is decided on the server — nothing in this app posts a
number of points, and `POST /v1/respect/prefs` only carries the two switches a
rider owns about themselves (`novice`, `board_opt_in`).

The boards have two axes, distance and smoothness, and there is no third. The
default view is the rider's own months; the club board is a tab away; the
public one is off until somebody turns it on. `BoardAxis` in
[`src/lib/respect.ts`](./src/lib/respect.ts) is a closed union so that
"fastest" cannot be added by typing it somewhere.

> **The ride card needs no new native module and no rebuild.** It is drawn
> with `react-native-svg` — already a dependency — and rasterised through the
> `toDataURL` that `<Svg>` already has, then shared with `expo-sharing`. Do
> not reach for `react-native-view-shot`: a drawn route is sharper, weighs a
> few kilobytes, carries our own colours, and redistributes nobody's map
> tiles. Layout and geometry live in
> [`src/lib/ridecard.ts`](./src/lib/ridecard.ts) and are unit tested; only the
> rendering is in the component.

## Shipping a build

Builds and uploads happen on this Mac. EAS is no longer in the path: its build
queue and its submission queue were the slowest part of a release, and the
credentials it held can live here instead.

```bash
npm run release:ios
```

That bumps the build number in `app.json`, runs `expo prebuild --clean` so the
native project matches the config, archives, exports an App Store `.ipa` and
uploads it. `--no-upload` stops after the `.ipa`; `--keep-build-number` reuses
the current one.

### The one credential it needs

An App Store Connect API key does both jobs: `xcodebuild` uses it to fetch or
create the distribution certificate and the two provisioning profiles (the app
and the Live Activity widget), and `altool` uses it to upload. Create it under
App Store Connect → Users and Access → Integrations → App Store Connect API
with the App Manager role. Apple serves the `.p8` once, so keep it outside this
repository.

```bash
mkdir -p ~/.appstoreconnect/private_keys
mv ~/Downloads/AuthKey_XXXXXXXXXX.p8 ~/.appstoreconnect/private_keys/
export ASC_KEY_ID=XXXXXXXXXX
export ASC_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

### Notes

- The build number lives in `app.json` now (`appVersionSource` is `local`), not
  on EAS's servers. EAS reached 9, so this repository starts at 10.
- CocoaPods normalises paths as Unicode and dies on a non-UTF-8 locale. The
  script exports `LANG`/`LC_ALL` for exactly that reason; a bare `pod install`
  in a non-interactive shell fails with `Encoding::CompatibilityError`.
- `ios/` is generated and gitignored. `expo prebuild --clean` is the source of
  truth, which is why the release script runs it rather than trusting whatever
  is on disk.
- `eas.json` is kept so a cloud build is still one command away if this Mac is
  ever unavailable.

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
