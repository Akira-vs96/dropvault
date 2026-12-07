# DropVault

Cross-platform instant content drop & sync service (notes, links with OpenGraph previews, and files) across Desktop, Web (PWA), iPhone, and Android — with Personal Vault, Favorites, and Shared Groups (Private, Public View, and Public Drop for unregistered guests).

## Monorepo Structure

- `/backend` — FastAPI + SQLAlchemy 2.0 (async) + Alembic + S3 Presigned URLs + OpenGraph parser (Render)
- `/web` — Next.js App Router + TypeScript + Tailwind CSS + shadcn/ui + PWA (Cloudflare / Vercel)
- `/mobile` — React Native + Expo + NativeWind + Expo Router (iOS & Android via Expo Go)

## Design System

- Figma: https://www.figma.com/design/L12NBS3s2zksRdgPM3bTOW
