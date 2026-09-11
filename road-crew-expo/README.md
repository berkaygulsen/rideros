# Rider OS (Expo)

React Native client for [Rider OS](./.docs/PRD.md): group motorcycle rides, voice, and live map. This repo is the mobile app. The Go API lives in a separate repository.

Voice never goes through the API. The client gets a LiveKit join JWT from Go and talks to the SFU directly. LiveKit API secrets do not belong in this app.

## Stack

- Expo SDK 54, TypeScript, Expo Router, development build (`expo-dev-client`)
- i18n: `tr` + `en` from day one
- Auth: Supabase email/password; Go profile via `POST /v1/users/me`
- Voice: `@livekit/react-native` (Faz 2 POC)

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

On a physical device, `localhost` is the phone itself. Point `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_LIVEKIT_URL` at your machine’s LAN IP. If Go returns `ws://localhost:7880` for the token URL, the app falls back to `EXPO_PUBLIC_LIVEKIT_URL`.

### Auth notes

- Use a real Supabase project URL and anon key in `.env` (placeholders will not sign in).
- In the Supabase dashboard, turn **Confirm email** off for local/dev. If it stays on, sign-up will not return a session — the app shows “check your email” instead.
- The Go API must use the same `SUPABASE_JWT_SECRET` as the project JWT secret, or `/v1/users/me` returns `401`.

### Voice POC (development build)

API, LiveKit, and your profile must be up (`docker compose` / `make run` in the Go repo). Then:

```bash
npx expo run:ios
# or
npx expo run:android
```

That compiles a native dev client once. After that, `npx expo start` reloads JS. Use two devices (or simulator + phone): one creates a POC room, the other types the 6-character code, both tap Connect.

VAD (open mic) is the default. Push-to-talk is an optional UI mode. Mute and active speakers are on the same screen.

Not in this slice: lock-screen / Android microphone foreground service polish, Bluetooth device picker, ride create/join product UI, maps.

## Current phase

Faz 2 (POC 1 path): LiveKit connect through Go `POST /v1/rides/{id}/voice/token`. Thin ride bootstrap on the Voice POC screen (create/start or join by code). Full ride CRUD stays Faz 3.

Product contract: [`.docs/DEV_PLAN_FRONTEND.md`](./.docs/DEV_PLAN_FRONTEND.md), [`.docs/API.md`](./.docs/API.md).
