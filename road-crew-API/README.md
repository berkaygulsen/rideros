# Rider OS API

Go backend for Rider OS. This repo is **API only** — the React Native app lives in a separate git repository.

The API does not carry audio. It authenticates riders, manages rides, and mints LiveKit room tokens. Voice traffic goes client → LiveKit SFU.

## Stack

- Go, chi, pgx, sqlc
- Postgres (Supabase in production; Compose locally)
- Redis (presence/location later; readiness ping now)
- LiveKit (token + room lifecycle)

## Local setup

```bash
cp .env.example .env
docker compose up -d
make run
```

- API: `http://localhost:8080`
- LiveKit (dev): `ws://localhost:7880` — API key `devkey`, secret `secret`
- Postgres: `postgres://rider:rider@localhost:5433/rider` (host 5433; 5432 is often taken by a local Postgres)
- Redis: `redis://localhost:6379/0`

`AUTO_MIGRATE=true` applies SQL in `migrations/` on boot.

### Auth

Requests (except `GET /healthz`, `GET /readyz`, `GET /v1/join/{code}`) need:

```
Authorization: Bearer <supabase_jwt>
```

The JWT `sub` claim is the user id. Supabase signs access tokens with **ES256**; `SUPABASE_URL` (same project as the app) is required so the API verifies them via JWKS and checks the issuer.

HS256 shared-secret tokens are **off by default**. Set `AUTH_ALLOW_HS256=true` with `SUPABASE_JWT_SECRET` only for local development — anyone with that secret can act as any user. Never enable it in production.

For local tests without Supabase (needs `AUTH_ALLOW_HS256=true`):

```bash
go run ./cmd/devtoken -sub 11111111-1111-1111-1111-111111111111
```

Use the same `SUPABASE_JWT_SECRET` as the API.

## Voice flow (frontend contract)

1. `POST /v1/users/me` — create profile after login
2. `POST /v1/rides` — create ride (default private)
3. Share `GET /v1/rides/{id}/invite` (link / QR / code)
4. Others: `GET /v1/join/{code}` then `POST /v1/rides/{id}/join` with `code` or `invite_token`
5. Owner: `POST /v1/rides/{id}/start` — LiveKit room `ride:{uuid}`
6. Members: `POST /v1/rides/{id}/voice/token` — connect to LiveKit with returned JWT
7. Owner: `POST /v1/rides/{id}/end`

Token is issued only if the caller is a **joined member** and the ride is **live**. LiveKit API secret never leaves this server.

LiveKit runs with `room.auto_create: false` ([livekit.yaml](./livekit.yaml)): only the API opens rooms (on start and on each token request) and closes them (on end/cancel). Leaving a live ride disconnects the rider and revokes their tokens for that room. Tokens last 15 minutes; LiveKit refreshes them for connected riders, and clients fetch a new one only after a full disconnect. Use the same room policy in production.

## Endpoints

| Method | Path | Auth |
|---|---|---|
| GET | `/healthz` | no |
| GET | `/readyz` | no |
| GET | `/v1/join/{code}` | no |
| POST/GET/PATCH | `/v1/users/me` | yes |
| POST/GET | `/v1/rides` | yes |
| GET/PATCH | `/v1/rides/{id}` | yes |
| POST | `/v1/rides/{id}/join` | yes |
| POST | `/v1/rides/{id}/leave` | yes |
| POST | `/v1/rides/{id}/start` | yes (owner) |
| POST | `/v1/rides/{id}/end` | yes (owner) |
| POST | `/v1/rides/{id}/cancel` | yes (owner) |
| GET | `/v1/rides/{id}/invite` | yes |
| POST | `/v1/rides/{id}/voice/token` | yes |
| POST | `/v1/rides/{id}/ws/ticket` | yes |
| POST | `/v1/clubs/{id}/ws/ticket` | yes |

A ride can also be `solo`: one rider, no invite, no LiveKit room. `Start` skips
room creation, `Join` and `PreviewByCode` refuse it, and `VoiceToken` returns
`ride_not_live`. Everything else — location, history, SOS — is an ordinary ride,
which is why solo is a visibility and not a second data model.

Private join body:

```json
{ "code": "ABC123", "invite_token": "..." }
```

Either field is enough. Public rides can join without them.

### Community (`internal/respect`)

| Method | Path | Auth |
|---|---|---|
| GET | `/v1/respect` | yes |
| GET | `/v1/respect/events` | yes |
| POST | `/v1/respect/prefs` | yes |
| GET | `/v1/respect/board` | yes |
| GET | `/v1/respect/board/public` | yes |
| GET | `/v1/clubs/{id}/board` | yes (member) |

No endpoint accepts a number of points. Awards are decided by the server off
something that happened — an SOS answered (`safety.Ack`), a hazard pin
somebody else confirmed (`hazard.Vote`), service done before it fell due
(`garage.CompleteReminder`), and the four decided at ride end
(`respect.AfterRide`: clean ride, sweep, mentoring, first ride of somebody you
brought). Distance on its own pays nothing and speed pays nothing ever.

Four properties hold it together: awards are idempotent on
`(user_id, kind, source_key)`; nothing self-verifies; there is a per-kind and
an overall cap per rolling day; and a revoked event takes its points back
while leaving the badge, which is permanent by design.

`POST /v1/respect/prefs` carries only `novice` and `board_opt_in` — the two
switches a rider owns about themselves.

The boards have two axes, distance and smoothness, and no third: `ClubBoard`
in [`internal/db/queries/respect.sql`](./internal/db/queries/respect.sql)
returns no time column at all. A ride whose `ride_sessions.max_speed_ms` went
past `domain.BoardSpeedCeilingMs` is excluded from the club board and counted
so the app can say so, and is absent from the public board entirely.

### WebSocket handshake

React Native cannot put a header on a WebSocket handshake, so the ride and club
sockets have to carry a credential in the query string — and nginx writes every
query string into its access log. They therefore take a **single-use ticket**,
not the bearer token: `POST /v1/rides/{id}/ws/ticket` (or the club equivalent)
with the token in the `Authorization` header, then connect with `?ticket=…`.
A ticket lives 60 seconds (`domain.WSTicketTTL`), is destroyed by the handshake
that spends it (`RedeemWSTicket` is a `DELETE … RETURNING`), and fits one room
only. Only its SHA-256 is stored, like a follow token. Every reconnect mints a
new one.

`?access_token=<jwt>` is still accepted, marked `ponytail:` in
[`internal/http/auth.go`](./internal/http/auth.go): the builds already on the
App Store and in TestFlight send it. Delete that branch once 1.1 is the oldest
version in the wild.

## Commands

```bash
make compose-up
make run
make sqlc              # regenerate internal/db/sqlcdb after query changes
make test              # unit tests (integration tests skip)
make test-integration  # + Postgres (rider_test db) and LiveKit from compose, with -race
make lint              # golangci-lint
make devtoken
```

Errors carry a stable `error.reason` (e.g. `ride_full`, `not_member`); clients branch on it, not on `message`. See [.docs/API.md](./.docs/API.md).

CI (`.github/workflows/ci.yml`) runs vet, `sqlc diff`, golangci-lint, and the full test suite against Postgres and LiveKit service containers.

## Website

`deploy/web/` holds the landing page, privacy policy, terms, support page, the
`/join/{code}` invite page and the page Supabase sends people to after they
confirm their email. Publish it with:

```bash
./deploy/web-deploy.sh                 # defaults to web.45-141-150-60.sslip.io
./deploy/web-deploy.sh rideros.com https://api.rideros.com
```

The pages carry `__DOMAIN__` and `__API_BASE__` placeholders, so moving to a
real domain is one argument. Remember to update `JOIN_BASE_URL` in the server
env and the Supabase Site URL at the same time.

## Out of scope (later phases)

Location WebSocket, SOS, push, ride history persist, Pro/Club.
