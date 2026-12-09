# KarateTech 3.0 — Wireless Kumite Controller V1.0 Architecture

## 1. End-to-End Signal Flow

```
Physical Controller (Bluetooth / 2.4GHz USB / Wired)
  → Hardware Adapter (src/lib/controllers/browserAdapter.ts, adapters.ts)
    → Gesture Decoder (src/lib/controllers/gesture.ts — 150ms chord window, hysteresis)
      → Tatami Controller Manager (src/lib/controllers/manager.ts — 4 judges, neutral check)
        → Authoritative Signal Gateway (/api/scoring/wireless/signal)
          → Server Auth & Tatami Isolation (src/lib/controllers/serverAuth.ts)
            → Transactional WKF Agreement RPC (kt_process_wireless_signal)
              → bouts.score_a / score_b + Immutable Audit Logs
                → BroadcastChannel ('wkf-scoreboard-sync') → Scoreboard & Spectator Display
```

## 2. Separation of Concerns

| Layer | Responsibility | File(s) |
| :--- | :--- | :--- |
| Hardware Discovery & Raw Input | Browser Gamepad API polling, focus/visibility guard, generation-isolated handles | `src/lib/controllers/browserAdapter.ts`, `src/lib/controllers/adapters.ts` |
| Logical Mapping & Profiles | Portable JSON profiles, strict schema validation, import/export, calibration state | `src/lib/controllers/profiles.ts` |
| Gesture Recognition | Monotonic 50–300ms (default 150ms) shoulder chord window, release lock, analog hysteresis | `src/lib/controllers/gesture.ts` |
| Judge Assignment & Safety | 4-judge (`J1`–`J4`) assignment, duplicate prevention, disconnect & poll-gap disarming | `src/lib/controllers/manager.ts` |
| WKF Agreement Rule Engine | Versioned `WKF-KUMITE-2024-2026-V1` 1500ms panel agreement, lower-score rule, Aiuchi conflict | `src/lib/controllers/wkfRules.ts` |
| Authoritative Server Gateway | Auth, role/tatami/tournament isolation, rate limiting, transactional RPC, audit logs | `src/lib/controllers/serverAuth.ts`, `src/app/api/scoring/wireless/*` |
| Database Schema & RLS | Per-tatami config (default OFF), signal dedup, immutable audit logs | `supabase/migrations/20261209120000_wireless_kumite_controller_v1.sql` |
| Operator UI | Submenu under Scoring Management (`/scoring/wireless-clickers`), 13-step calibration wizard | `src/components/WirelessClickersWorkspace.tsx` |

## 3. Modular Hardware Adapter Roadmap

`src/lib/controllers/adapters.ts` defines `ExtendedHardwareAdapter` and `ADAPTER_CATALOG` for:
- `gamepad` (Browser Gamepad API — Bluetooth, 2.4 GHz USB, USB wired)
- `usb-hid` (WebHID dedicated referee clickers — interface reserved, `physicallyVerified: false`)
- `bluetooth-hid` (Bluetooth GATT/HID — interface reserved, `physicallyVerified: false`)
- `serial` (WebSerial receiver hubs — interface reserved, `physicallyVerified: false`)
- `vendor-sdk` (Vendor SDK bridge — interface reserved, `physicallyVerified: false`)

Hardware compatibility is never claimed until physical acceptance testing passes.
