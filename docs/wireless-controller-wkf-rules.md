# KarateTech 3.0 — Official WKF Kumite Rule Verification

## 1. Rule Reference
- **Edition**: World Karate Federation (WKF) Kumite Competition Rules (2024 / 2026)
- **Effective Date**: 1 January 2024 (continued 2026)
- **Relevant Articles**:
  - **Article 4**: Judging Operation (1 Referee + 4 Corner Judges)
  - **Article 6 & Article 8**: Scoring Criteria (`Yuko = 1`, `Waza-ari = 2`, `Ippon = 3`), Judge Agreement, Lower-Score Rule on differing values, and *Aiuchi* (simultaneous techniques)
  - **Electronic Scoring / Joystick Protocol**: `1500 ms` (1.5 seconds) judge agreement window and post-time grace
- **Rule Version Identifier**: `WKF-KUMITE-2024-2026-V1`

## 2. Implemented Rules (`src/lib/controllers/wkfRules.ts` & `kt_process_wireless_signal`)
1. **Minimum Agreement**: At least **2 of 4** corner judges (`J1`–`J4`) must signal a score for the **same competitor (`AKA` or `AO`)** within `1500 ms`. Single-judge signals never award points.
2. **One Vote Per Judge Per Exchange**: Multiple signals from the same judge within an active exchange window are deduplicated (earliest signal kept).
3. **Differing Values for the Same Competitor**: When agreeing judges submit different point values (e.g., `Yuko (1)` and `Waza-ari (2)`), the **lower score (`1`) is established** per WKF rules.
4. **Simultaneous AKA & AO Agreement (*Aiuchi*)**: When both `AKA` and `AO` receive `>= 2` agreeing judge signals in the same `1500 ms` window, **no automatic score is awarded** (`AIUCHI_CONFLICT`) and the exchange is flagged for Referee decision.
5. **Completed Bout Protection**: Signals submitted after a bout is `Completed` are rejected (`BOUT_FINALIZED`).

## 3. Separation of Timing Windows
- **150 ms Hardware Gesture Window (`chordMs`)**: Combines `L1 + L2` (or `R1 + R2`) on a single controller into Ippon (3).
- **1500 ms WKF Agreement Window (`agreementWindowMs`)**: Evaluates consensus across the 4 corner judges on the server.
