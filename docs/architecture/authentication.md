# Authentication architecture

This document describes the authentication implementation currently present in Poolr. It covers registration, login, JWT-protected profile access, environment validation, and login rate limiting. Cross-cutting `/v1` routing, request IDs, and error-envelope behavior are documented in [API contracts and request correlation](api-contracts.md).

## System overview

```mermaid
flowchart LR
    Client[HTTP client]

    subgraph API[Poolr Express API]
        JSON[express.json]
        Router[Auth router]
        LoginLimit[Login rate limiter\n10 requests / 15 minutes / IP\nin-memory store]
        AuthGuard[Account and role guards]
        Controller[Auth controllers]
        Validator[Zod schemas]
        Service[Auth service]
        JWT[JWT utility\nHS256, 60-minute access token]
    end

    Passwords[Argon2id and legacy bcrypt]
    Mongo[(MongoDB users collection)]
    Env[Validated environment\nMONGO_URI and JWT_SECRET]

    Client --> JSON --> Router
    Router -->|POST /v1/auth/register| Controller
    Router -->|POST /v1/auth/login| LoginLimit --> Controller
    Router -->|GET /v1/me| AuthGuard --> Controller
    Controller --> Validator
    Controller --> Service
    AuthGuard -->|account lookup| Mongo
    Service --> Passwords
    Service --> Mongo
    Service --> JWT
    AuthGuard --> JWT
    JWT --> Env
    Mongo --> Env
```

The Express application assigns a request ID, installs JSON parsing, and then mounts the coordinated router under `/v1`. The router applies authentication middleware at the individual route level:

| Route | Middleware and handler order | Purpose |
|---|---|---|
| `POST /v1/auth/register` | `registerController` | Validate input, hash the password, create a user, and return an access token. |
| `POST /v1/auth/login` | `loginRateLimiter` → `loginController` | Enforce the per-IP request allowance before validation or credential work. |
| `GET /v1/me` | `requireUser` → `getMeController` | Verify the token and load the current account. |
| `GET /v1/me/rides`, `GET /v1/rides/search`, `GET /v1/rides/:id` | `requireUser` → ride controller | Require an existing account. My Rides remains scoped to that account. |
| `POST /v1/rides` | `requireDriver` → `createRideController` | Require the current account to have driver capability. |

At process startup, `validateEnv()` requires a non-empty `MONGO_URI` and a `JWT_SECRET` of at least 32 characters before the database connection is opened or the HTTP server starts listening. JWT signing and verification also reject a missing or short secret at the point of use.

## Registration sequence

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant Router as Auth router
    participant Controller as registerController
    participant Schema as registerSchema
    participant Service as registerUser
    participant Argon as Argon2id
    participant Mongo as MongoDB / UserModel

    Client->>Router: POST /v1/auth/register
    Router->>Controller: request
    Controller->>Schema: safeParse(body)
    alt Invalid input
        Schema-->>Controller: validation errors
        Controller-->>Client: 400 Invalid registration data
    else Valid input
        Schema-->>Controller: normalized input
        Controller->>Service: registerUser(input)
        Service->>Mongo: findOne({ email })
        alt Email already exists
            Mongo-->>Service: existing user
            Service-->>Controller: EmailAlreadyExistsError
            Controller-->>Client: 409 Email already registered
        else Email is available
            Service->>Argon: hash password with a random salt
            Argon-->>Service: encoded password hash
            Service->>Mongo: create account with USER role by default
            Mongo-->>Service: user document
            Service-->>Controller: token and safe user fields
            Controller-->>Client: 201 { user, accessToken }
        end
    end
```

Registration trims the name and normalizes the email to lowercase. It retains the existing password contract of at least eight characters and at most 72 UTF-8 bytes. Argon2id stores a salted hash with 19 MiB of memory, two iterations, and one lane. [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

Public registration grants the `USER` role. Users can opt into driver capability through `isDriver`. The response contains `{ user, accessToken }`, with the user's ID, name, email, and driver capability. A duplicate email returns `409 EMAIL_TAKEN`, including when concurrent requests race the unique index.

## Login and password upgrade

The login service fetches the stored hash explicitly and verifies it with Argon2id or legacy bcrypt. Unknown emails and wrong passwords return the same `401 INVALID_CREDENTIALS` response. During migration, each rejected credential check does one Argon2id verification and one bcrypt comparison, using dummy hashes where needed to keep the work comparable.

A successful bcrypt login verifies the password before attempting the upgrade. The update matches both the account ID and the previous hash, so a concurrent upgrade cannot overwrite a newer hash. The login still succeeds if the upgrade write fails, and the next successful login can retry. Inputs longer than bcrypt's 72-byte limit can still pass legacy verification, but only inputs within that limit may replace the hash.

For a multi-instance rollout, route auth traffic to a version that can read both hash formats before enabling it on upgraded accounts. A rollback to a bcrypt-only build cannot authenticate accounts with Argon2id hashes.

## Account and role guards

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant Guard as requireUser
    participant JWT as jsonwebtoken.verify
    participant Controller as getMeController
    participant Mongo as MongoDB / UserModel

    Client->>Guard: GET /v1/me with Authorization header
    alt Header is missing or not exactly Bearer token
        Guard-->>Client: 401
    else Header format is valid
        Guard->>JWT: verify(token, JWT_SECRET, HS256)
        alt Token is invalid, expired, or has invalid identity claims
            JWT-->>Guard: verification failure or invalid payload
            Guard-->>Client: 401
        else Token is valid
            JWT-->>Guard: payload with userId
            Guard->>Mongo: findById(userId)
            alt User no longer exists
                Mongo-->>Guard: no user
                Guard-->>Client: 404 User not found
            else User exists
                Mongo-->>Guard: user
                Guard->>Controller: attach the current account
                Controller-->>Client: 200 with public user fields
            end
        end
    end
```

Access tokens use HS256, identify the user's MongoDB ObjectId, and expire after 60 minutes. `requireUser` verifies the token and loads the current account before entering a protected route. A missing or invalid token returns `401 UNAUTHENTICATED`. A valid token for a deleted account returns `404 NOT_FOUND`.

`requireDriver` adds a check for `isDriver`. `requireAdmin` adds a check for the stored `ADMIN` role. An authenticated account lacking the required permission receives `403 FORBIDDEN`. The guard uses the current database record, so a role change takes effect on the next request with the same token. An admin account needs driver capability to offer rides. Accounts created before the role field use the `USER` default. Admin provisioning and admin-only product endpoints remain part of the matcher milestone.

## Rate-limiter construction and placement

`createLoginRateLimiter()` is a factory rather than only a singleton. Production exports `loginRateLimiter = createLoginRateLimiter()` with the default limit of 10. Focused tests create a fresh limiter with a small limit for each test, preventing counters from leaking between cases and keeping the tests fast. The real-route integration test uses the production singleton and verifies ten HTTP 400 responses followed by one HTTP 429 response.

The limiter is intentionally narrow in scope: it protects only `POST /v1/auth/login`. Registration, `/v1/me`, health checks, and any future routes are not affected by this middleware instance.

## Error and response boundaries

- Registration validation failures return HTTP 400; duplicate emails return HTTP 409.
- Login validation failures return HTTP 400; unknown email and wrong password deliberately share the generic HTTP 401 response `Invalid email or password`.
- Login throttling returns HTTP 429 with the shared `RATE_LIMITED` error envelope.
- Unexpected registration or login failures return `500 INTERNAL` without exposing internal error details in the response.
- Every error includes an `X-Request-Id` header and the same ID in `error.requestId`.
- Missing, malformed, invalid, or expired credentials on `/v1/me` return HTTP 401; a valid token for a deleted user returns HTTP 404.

## Verification

Auth integration tests cover Argon2id registration, existing-account bcrypt verification, repeat login after upgrade, concurrent login, a failed upgrade write, and bcrypt's UTF-8 byte boundary. Guard tests cover live role changes, deleted accounts, token claims, and driver authorization.

The rate-limiter tests verify:

- requests at the configured limit are allowed;
- the next request returns HTTP 429 and the expected JSON body;
- the standard `RateLimit` response header is present; and
- the production `/v1/auth/login` route counts malformed requests before controller validation and blocks request 11.

## Current limitations

- The default in-memory store is local to one Node.js process. Counters reset on restart and are not shared across replicas, so the effective allowance increases when traffic is distributed across multiple instances.
- IP-based limiting can group users behind the same NAT and can be evaded by attackers able to rotate source addresses.
- Correct client identification depends on Express proxy configuration matching the deployment topology. `trust proxy` is not configured in the current application.
- The limiter protects the endpoint, not an account identifier. It does not implement progressive delays, CAPTCHA, account lockout, or risk-based controls.
- The middleware counts all login requests, including malformed requests and successful logins; it does not reset a client's counter after successful authentication.
- There is no external store, cross-process coordination, fail-open/fail-closed policy, or limiter observability yet.
- Rate limiting reduces online guessing volume but does not replace strong passwords, secure secret management, monitoring, or broader abuse controls.

