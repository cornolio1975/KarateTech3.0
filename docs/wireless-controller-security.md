# KarateTech 3.0 — Wireless Controller Security Architecture

## 1. Threat Model & Mitigations
| Threat | Mitigation Implemented | Verification |
| :--- | :--- | :--- |
| Unauthenticated / anonymous scoring | Server routes require valid Supabase Auth session (`authorizeWirelessOperator`); RLS denies all `anon` access to wireless tables | `wireless-routes.test.ts`, `wireless-db.test.ts` |
| Forged role or client-side bypass | Server queries `system_users` via `service_role` and ignores client-supplied role/timestamp headers | `src/lib/controllers/serverAuth.ts` |
| Cross-tatami / cross-tournament tampering | `Co-Admin` scoped to assigned tatami & `karate_tournament_assignments`; RPC locks `(tournament_id, tatami_id)` and checks `active_bout_id` | `wireless-db.test.ts`, `wireless-routes.test.ts` |
| Duplicate / replay signal attacks | Unique constraint `uq_kt_wireless_signal_event (tournament_id, event_id)` + sliding-window rate limiting + rotated `session_token_id` with 2h TTL | `20261209120000_wireless_kumite_controller_v1.sql` |
| Scoring while Wireless OFF or bout completed | Server RPC rejects `WIRELESS_DISABLED`, `INACTIVE_OR_MISMATCHED_BOUT`, `INVALID_OR_EXPIRED_SESSION`, and `BOUT_FINALIZED` | `wireless-db.test.ts` |
| Direct DB / RLS bypass | `REVOKE ALL` from `PUBLIC, anon, authenticated`; `kt_process_wireless_signal` is `SECURITY DEFINER SET search_path = public, pg_temp` executable only by `service_role` | `wireless-db.test.ts` |
| Audit tampering | `trg_kwjs_immutable` and `trg_kwal_immutable` triggers prevent `DELETE` / `UPDATE` on signal and audit logs | `wireless-db.test.ts` |
| Malicious imported controller profiles | Strict schema, range (`50–300ms`), uniqueness, and size (`16KB`) checks; imported profiles force `calibrationVerified: false` | `manager.test.ts` |
