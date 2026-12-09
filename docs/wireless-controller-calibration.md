# KarateTech 3.0 — Wireless Controller Calibration Guide

## 1. Purpose
Physical button indices vary across Bluetooth, 2.4 GHz USB, and wired controllers. Physical button indices are never hardcoded; every controller must be calibrated via the **Calibration Wizard** in `/scoring/wireless-clickers`.

Calibration mode is strictly sandboxed and **never awards real competition points**.

## 2. Calibration Procedure (13 Steps)
1. Select the target judge (`J1`–`J4`).
2. Select the discovered physical controller (or press a button for Press-to-Identify).
3. **Release all buttons** until neutral state is confirmed.
4. Press **L1** (AKA Yuko) — index detected.
5. Press **L2** (AKA Waza-ari) — index detected.
6. Press **R1** (AO Yuko) — index detected.
7. Press **R2** (AO Waza-ari) — index detected.
8. Verify all 4 indices are distinct (duplicate indices are rejected).
9. Test **AKA Yuko** (`L1`).
10. Test **AKA Waza-ari** (`L2`).
11. Test **AKA Ippon** (`L1 + L2` within chord window).
12. Test **AO Yuko** (`R1`), **AO Waza-ari** (`R2`), and **AO Ippon** (`R1 + R2`).
13. Save the validated controller profile (`calibrationVerified: true`).

## 3. Configurable Parameters
- **Combination Window (`chordMs`)**: `50–300 ms` (default `150 ms`).
- **Activation Threshold (`activation`)**: default `0.65` (analog triggers must reach `>= 0.65`).
- **Release Threshold (`release`)**: default `0.25` (must drop to `<= 0.25` before next gesture).
