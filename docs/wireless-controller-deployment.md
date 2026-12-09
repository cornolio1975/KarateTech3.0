# KarateTech 3.0 — Wireless Controller Deployment Guide

## 1. Pre-Deployment Checklist
- **Production Domain**: `https://karatetech3.spsportdatasolution.org` (Hostinger Node.js)
- **Previous Production Commit (`origin/main`)**: `1eb47a553f5e5f476502591d82445e8558dd2d39`
- **Development Branch**: `feature/wireless-kumite-controller-v1`
- **Database Backup**: `backups/karatetech-supabase-backup-2026-12-09.json` (`42` tables, `3,601,391` bytes, SHA-256: `84cdaae7922062d85c949d08af7d783067c311c6d85f1af7476cd0005fce179`)
- **Feature Default**: Wireless Clickers are **OFF by default** (`wireless_enabled = false`, `scoring_mode = 'manual'`).

## 2. Database Migration (KarateTech Supabase `wbwnnjfmfcpzjfbsyrvq` Only)
> [!CAUTION]
> Apply **only** to KarateTech Supabase (`wbwnnjfmfcpzjfbsyrvq`). Do **not** apply to SCMS (`burkkjwkgwfmzcdelwqn`), Command Center, or LMS.

Apply `supabase/migrations/20261209120000_wireless_kumite_controller_v1.sql` via Supabase SQL Editor or authenticated CLI.

## 3. Hostinger Application Build & Runtime
- **Build Command**: `npm run build:hostinger` (invokes `scripts/build-server.mjs` with `BUILD_TARGET=server`, preserving all `/api/*` routes)
- **Startup Command**: `node .next/standalone/server.js` (or Hostinger Node.js entry)
- **Required Server Environment Variables**:
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY` (server-only; never `NEXT_PUBLIC_*`)
  - `SCMS_API_KEY` & `SCMS_TOURNAMENT_ID` (preserve existing SCMS receiver config)

## 4. Approval Gate
Do **not** merge `feature/wireless-kumite-controller-v1` into `main` or deploy to production until explicit user approval is granted.
