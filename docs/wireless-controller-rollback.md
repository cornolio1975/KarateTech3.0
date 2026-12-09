# KarateTech 3.0 — Wireless Controller Rollback Procedure

## 1. Emergency In-Tournament Disablement (Zero Downtime)
1. Click **Emergency OFF** in `/scoring/wireless-clickers`, OR run in Supabase SQL Editor (`wbwnnjfmfcpzjfbsyrvq`):
   ```sql
   UPDATE public.kt_wireless_tatami_configs
   SET wireless_enabled = FALSE,
       scoring_mode = 'manual',
       session_token_id = NULL,
       session_expires_at = NULL,
       updated_at = NOW();
   ```
2. Existing manual Kumite scoring in Operator Console and Spectator Display continues uninterrupted.

## 2. Application Rollback (Hostinger)
- **Previous Production Commit (`origin/main`)**: `1eb47a553f5e5f476502591d82445e8558dd2d39`
- **Commands**:
  ```bash
  git checkout main
  npm ci
  npm run build:hostinger
  ```
  Redeploy the `main` build artifact on Hostinger.

## 3. Database Compatibility & Data Preservation
- **Do NOT restore an old database snapshot over live tournament results.**
- `20261209120000_wireless_kumite_controller_v1.sql` is purely additive (`kt_wireless_*` tables and `kt_process_wireless_signal` RPC). Rolling back the application to `main` is 100% compatible with the database schema and preserves all tournament, bout, athlete, and SCMS records.
