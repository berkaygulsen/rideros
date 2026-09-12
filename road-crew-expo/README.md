# Rider OS (Expo)

React Native client for [Rider OS](./.docs/PRD.md): group motorcycle rides, voice, and live map. This repo is the mobile app. The Go API lives in a separate repository.

Voice never goes through the API. The client gets a LiveKit join JWT from Go and talks to the SFU directly. LiveKit API secrets do not belong in this app.

## Stack

- Expo SDK 54, TypeScript, Expo Router, development build (`expo-dev-client`)
- i18n: `tr` + `en` from day one
- Auth: Supabase email/password; session in Keychain / Keystore (`expo-secure-store`); Go profile via `POST /v1/users/me`
- Voice: `@livekit/react-native` (Faz 2 POC); Android background mic via a notifee foreground service

LiveKit needs native WebRTC. **Expo Go cannot run voice.** Auth and profile still work in Expo Go; the Voice POC screen tells you to build a dev client.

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

`.env` is gitignored, so EAS Build never sees it: the values for cloud builds
live in `eas.json` under each profile's `env`. Read them only as static
`process.env.EXPO_PUBLIC_*` expressions (see [`src/lib/env.ts`](./src/lib/env.ts)) —
a dynamic lookup works in development and ships empty in a release build.

On a physical device, `localhost` is the phone itself. Point `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_LIVEKIT_URL` at your machine’s LAN IP — or at the deployed server (`https://api.45-141-150-60.sslip.io`, `wss://lk.45-141-150-60.sslip.io`), which is the only way to test over mobile data. If Go returns `ws://localhost:7880` for the token URL, the app falls back to `EXPO_PUBLIC_LIVEKIT_URL`.

### Auth notes

- Use a real Supabase project URL and anon key in `.env` (placeholders will not sign in).
- In the Supabase dashboard, turn **Confirm email** off for local/dev. If it stays on, sign-up will not return a session — the app shows “check your email” instead.
- The Go API must point `SUPABASE_URL` at the same project (it verifies ES256 tokens via JWKS), or `/v1/users/me` returns `401`.

### Voice POC (development build)

API, LiveKit, and your profile must be up (`docker compose` / `make run` in the Go repo). Then:

```bash
npx expo run:ios
# or
npx expo run:android
```

That compiles a native dev client once. After that, `npx expo start` reloads JS. Use two devices (or simulator + phone): one creates a POC room, the other types the 6-character code, both tap Connect.

VAD (open mic) is the default. Push-to-talk is an optional UI mode. Mute and active speakers are on the same screen.

What the POC screen does beyond connect/mute/PTT:

- **Background voice.** Before connecting it asks for microphone, Bluetooth, and notification permission, starts the native audio session, and on Android starts a `microphone` foreground service (persistent “Ride voice is on” notification). Without that service Android 14+ cuts the mic when the screen locks. The manifest side is [`plugins/withVoiceForegroundService.js`](./plugins/withVoiceForegroundService.js); `npm run check:android-manifest` guards it.
- **Reconnect.** Short drops are handled inside LiveKit. If the SDK gives up (long tunnel), the app fetches a fresh token and reconnects with backoff while the audio session and foreground service stay up. Mute state survives. If the ride ended or you are no longer a member, it stops and says why.
- **Cleanup.** Leaving the screen cancels the owner’s draft ride, ends the owner’s live ride, or leaves as a rider — no orphaned live rides.

Still to verify on real devices: lock screen on Android 14+ and iOS, Cardo/Sena routing (POC 2–4).

Not in this slice: Bluetooth device picker, ride create/join product UI, maps.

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
npm run lint
npm run check:native             # Android mic FGS + iOS permissions/privacy manifest
npm run sync-docs                # copy product docs from ../road-crew-API/.docs
```

CI (`.github/workflows/ci.yml`) runs all of the above plus iOS/Android JS bundling. API errors are handled by `error.reason` (see [`src/lib/ride-errors.ts`](./src/lib/ride-errors.ts)), never by message text.

## Current phase

Faz 2 (POC 1 path): LiveKit connect through Go `POST /v1/rides/{id}/voice/token`. Thin ride bootstrap on the Voice POC screen (create/start or join by code). Full ride CRUD stays Faz 3.

Product contract: [`.docs/DEV_PLAN_FRONTEND.md`](./.docs/DEV_PLAN_FRONTEND.md), [`.docs/API.md`](./.docs/API.md).
