# KarateTech 3.0 — Wireless Controller Hardware Acceptance Procedure

**Current Status**: `PENDING PHYSICAL HARDWARE` (Software & PGlite simulation checks pass; physical 4-controller and 8-controller multi-tatami acceptance must be executed on site prior to live tournament use).

## 1. Required Equipment
- 4 physical wireless controllers for Tatami 1 + 4 additional wireless controllers for Tatami 2 (8 total for simultaneous multi-tatami testing)
- 2 tournament scoring PCs (Tatami 1 & Tatami 2)
- 1 spectator display (`/display`)
- Supported Chromium-based browser (Chrome / Edge) with Browser Gamepad API

## 2. Acceptance Test Matrix
| Test Case | Procedure | Expected Result | Status |
| :--- | :--- | :--- | :--- |
| Individual calibration | Run 13-step Calibration Wizard on J1–J4 | All 6 gestures verified per judge; profile saved | PENDING |
| Simultaneous judge agreement | Press AKA Yuko on J1 & J2 within 1500ms | Score increments +1 AKA; spectator display updates | PENDING |
| Differing value rule | J1 presses AKA Yuko (1), J2 presses AKA Ippon (3) | Lower score (+1) established | PENDING |
| Aiuchi conflict | J1/J2 press AKA, J3/J4 press AO simultaneously | 0 pts awarded; flagged for Referee | PENDING |
| Held button / rapid press | Hold L1 for 5s; rapidly tap R1 10x | Held button fires once; rapid taps require release | PENDING |
| USB receiver removal / BT drop | Unplug 1 receiver during active bout | Immediate safe disarm, warning shown, scores preserved | PENDING |
| Focus loss & browser refresh | Alt-Tab away or F5 reload during active bout | Wireless disarms safely; requires re-verification | PENDING |
| Multi-tatami isolation | Run Tatami 1 & Tatami 2 concurrently (8 pads) | Zero cross-tatami interference or duplicate awards | PENDING |
| Emergency manual fallback | Click Emergency OFF mid-bout | Instant Manual mode; operator scores manually | PENDING |

## 3. Recording Template
- **Hardware Model**:
- **OS / Browser Version**:
- **Connection Type (BT / 2.4GHz / USB)**:
- **Measured Input Latency (ms)**:
- **Missed / Duplicate / False Signals**:
- **Sign-off**:
