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

The JWT `sub` claim is the user id. New Supabase projects sign with **ES256**; set `SUPABASE_URL` (same project as the app) so the API verifies via JWKS. `SUPABASE_JWT_SECRET` is still used for HS256 (`cmd/devtoken` and legacy tokens).

For local tests without Supabase:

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
| GET | `/v1/rides/{id}/invite` | yes |
| POST | `/v1/rides/{id}/voice/token` | yes |

Private join body:

```json
{ "code": "ABC123", "invite_token": "..." }
```

Either field is enough. Public rides can join without them.

## Commands

```bash
make compose-up
make run
make sqlc          # regenerate internal/db/sqlcdb after query changes
make test
make devtoken
```

## Out of scope (later phases)

Location WebSocket, SOS, push, ride history persist, Pro/Club.
