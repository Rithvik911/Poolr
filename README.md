# Poolr

[![CI](https://github.com/Rithvik911/Poolr/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Rithvik911/Poolr/actions/workflows/ci.yml)

Poolr is a carpooling app with a React web client and a TypeScript API backed by Express and MongoDB. Drivers publish rides by drawing a route, and riders search for scheduled rides near a pickup point.

The project is under active development. Claims in this README describe only behavior currently backed by tests or recorded experiments.

## What's built

- Express application with JSON request parsing and a public health endpoint.
- Environment validation for MongoDB and JWT configuration.
- User registration with normalized email and Argon2id password hashing. Existing bcrypt hashes upgrade after a successful login.
- Login with JWT access tokens, generic credential failures, and IP-based rate limiting.
- Protected current-user endpoint.
- Account, driver, and admin guards. Driver capability remains independent of the admin role.
- Authenticated Ride creation with:
  - GeoJSON `LineString` routes in `[longitude, latitude]` order
  - 2–500 coordinates
  - support for looping routes
  - rejection of consecutive duplicate points and antimeridian crossings
  - server-derived route length using Turf
  - origin and destination derived from the first and last route coordinates
  - departure from 5 minutes through 90 days in the future
  - 1–8 seats
  - integer INR pricing in paise
  - server-controlled ownership, status, and available seats
- Authenticated Ride retrieval by ID with malformed-ID and not-found handling.
- Authenticated driver Ride listing with owner-scoped, stable cursor pagination.
- Authenticated pickup-only Ride search with safe geographic candidate filtering, exact Turf walking distance, and deterministic ranking.
- Explicit MongoDB migration for Ride indexes, seat validation, and unique user email indexing.
- React client for registration, sign-in, pickup search, ride details, publishing, and My Rides. See the [web client setup](web/README.md) for map and demo settings.
- CI checks for the API and web client, including the database migration, backend coverage, web tests, and the web production build.

## Requirements

- Node.js 24.11 or newer in the 24.x line
- npm
- Docker Desktop with Docker Compose

## Local setup

Install dependencies:

```powershell
npm ci
```

Create the local environment file:

```powershell
Copy-Item .env.example .env
```

Replace the example JWT secret in `.env` with a strong local secret.

Start MongoDB:

```powershell
docker compose up --detach --wait mongo
```

Apply database indexes and validators:

```powershell
npm run db:migrate
```

Start the API in watch mode:

```powershell
npm run dev
```

In a second terminal at the repository root, start the web client.

```powershell
cd web
npm ci
npm run dev
```

Open `http://localhost:5174`. The web development server forwards API requests to `http://localhost:3000`.

## Verification

Run lint and check formatting from the repository root.

```powershell
npm run lint
npm run format:check
```

The formatter checks changed TypeScript, JavaScript, JSON, and YAML files. CI compares pull requests against their base commit. To preview the same check locally, run `npm run format:check -- origin/main`. To format a file, run `npm run format -- "path/to/file.ts"`.

Running `npm ci` at the repository root enables the Git hooks. If dependencies are already installed, run `npm run prepare`. Before each commit, lint-staged runs ESLint on staged TypeScript and formats staged TypeScript, JavaScript, JSON, and YAML. Commit messages follow Conventional Commits, for example `fix(auth): preserve existing logins`.

Run the API checks from the repository root with the MongoDB replica set running. The suite drops the separate `poolr_test` database after each test file.

```powershell
$env:MONGO_URI = "mongodb://localhost:27017/poolr_test?replicaSet=rs0"
$env:JWT_SECRET = "poolr-local-test-only-secret-at-least-32-characters"
npx tsc --noEmit
npm run test:typecheck
npm run test:coverage
```

Run the web checks from the repository root.

```powershell
cd web
npm run typecheck
npm test
npm run build
```

## Current endpoints

- `GET /health`
- `GET /ready`
- `POST /v1/auth/register`
- `POST /v1/auth/login`
- `GET /v1/me`
- `POST /v1/rides`
- `GET /v1/rides/search?pickupLng=77.5946&pickupLat=12.9716`
- `GET /v1/rides/:id`
- `GET /v1/me/rides?limit=10&cursor=...`

## Roadmap

### v0.1

- Complete fresh-clone verification.

### Later milestones

- v0.2: full route-aware pickup/drop-off search and correctness benchmarks.
- v0.3: transactional, idempotent, concurrency-tested booking.
- v0.4: flexible ride requests and deterministic batch matching.
- v0.5: Redis experiments, rate limiting, and load testing.
- v1.0: OpenAPI, refresh-token rotation, deployment, and portfolio polish.

## Current limitations

- Payments, chat, live tracking, notifications, and ratings are outside the current app.
- Search is pickup-only; drop-off matching and route-order checks remain v0.2 work.
- Walking distance is straight-line Turf distance, not pedestrian road-network distance.
- Booking is available only in the web client's labelled demo mode.
- Benchmarks use synthetic data and do not represent production traffic.
- Pre-Sprint-2 unversioned route aliases are intentionally unsupported and return the standard 404 error envelope.

See `docs/versions.md` for the complete milestone checklist and `docs/LOG.md` for recorded implementation evidence.
