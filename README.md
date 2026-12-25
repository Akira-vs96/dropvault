# DropVault

Cross-platform instant content drop & sync service (notes, links with OpenGraph previews, voice notes, and files) across Desktop, Web (PWA), iPhone, and Android — with Personal Vault, Collections, Favorites, View-Once protection, PIN locks, and Shared Groups (Private, Public View, and Public Drop for unregistered guests).

## Monorepo Structure

- `/backend` — FastAPI + SQLAlchemy 2.0 (async) + Alembic + Cloudflare R2 Presigned URLs + OpenGraph parser (Render + Neon Postgres)
- `/web` — Next.js 15 App Router (static export) + TypeScript + Tailwind CSS + TanStack Query + PWA (Cloudflare Pages)
- `/mobile` — React Native + Expo + NativeWind + Expo Router (iOS & Android via Expo Go)

## Free-Tier Architecture (Render / Neon / Cloudflare)

- **Render liveness vs readiness:** `GET /health` returns `{ "status": "ok" }` without touching PostgreSQL so Render health checks never keep Neon awake. Use `GET /health/ready` when you explicitly want to verify database connectivity.
- **Cold-start UX:** The web client tracks in-flight API requests; after 2.5 seconds it displays a non-blocking wake banner. Transient `502`/`503`/`504` responses are retried automatically on idempotent requests (and auth bootstrap) without logging users out during token refresh.
- **Neon Postgres pooling & indexes:** Pool is tuned for free-tier limits (`pool_size=3`, `max_overflow=5`, `pool_recycle=240`, `pool_timeout=15`). List endpoints (`groups`, `collections`, `favorites`, `bulk-delete`) use batched SQL queries with dedicated indexes on `item_views`, `item_reactions`, and `item_comments` (migration `0008_audit_indexes`).
- **Cloudflare Pages headers & static export:** `web/public/_headers` configures security headers and long-lived immutable caching for `/_next/static/*`, while keeping `/sw.js` revalidated (`max-age=0, must-revalidate`).
- **Security hardening:** SSRF-safe OpenGraph fetcher (manual redirect re-validation, IPv4-mapped IPv6 blocking, 300 KB streaming cap), strict `file_key` scope validation, `http`/`https` link validation, protected-item search isolation, per-IP rate limiting on auth and public endpoints, security headers middleware, and non-blocking async R2/WebPush operations.

## Local Development

### Backend
```bash
cd backend
cp .env.example .env
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### Web
```bash
cd web
cp .env.example .env.local
npm install
npm run dev
```

### Mobile
```bash
cd mobile
cp .env.example .env
npm install
npx expo start
```

## Verification Commands

### Backend tests
```bash
cd backend
.venv/bin/pytest -v
```

### Web lint, typecheck, tests & build
```bash
cd web
npm run lint
npm run typecheck
npm test
npm run build
```

## Environment Variables

See:
- `backend/.env.example` — `ENVIRONMENT`, `DATABASE_URL`, `JWT_*`, `S3_*`, `CORS_ORIGINS`, file/quota limits, optional `VAPID_*` keys
- `web/.env.example` — `NEXT_PUBLIC_API_URL`
- `mobile/.env.example` — `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_WEB_URL`

## Design System

- Figma: https://www.figma.com/design/L12NBS3s2zksRdgPM3bTOW
