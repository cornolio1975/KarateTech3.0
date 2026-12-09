# KarateTech 3.0 — Wireless Kumite Controller User Guide

## 1. Accessing Wireless Clickers
Open **Scoring Management → Wireless Clickers** (`/scoring/wireless-clickers`) or click **Wireless Clickers** in the Operator Console top bar.

## 2. Default Safe State
- Wireless Clickers are **OFF by default** (`Manual Mode`) on every tournament, every tatami, and every page reload.
- Even if a previous session had Wireless ON, reloading the browser safely disarms hardware and requires explicit verification & re-arming.

## 3. Operating Modes
1. **Manual Mode (Default / OFF)**: Existing manual scoreboard controls operate normally; wireless signals are rejected at both client and server.
2. **Wireless Mode**: Four corner judges (`J1`–`J4`) submit signals processed by the WKF agreement engine (`>= 2` judges within `1500ms`).
3. **Hybrid Mode**: Electronic judge agreement plus authorized operator/referee manual corrections with audit trail.

## 4. Button Mapping (Top-Edge Shoulder Buttons Only)
| Score | AKA (Red) | AO (Blue) |
| :--- | :--- | :--- |
| **Yuko (1 pt)** | `L1` | `R1` |
| **Waza-ari (2 pts)** | `L2` | `R2` |
| **Ippon (3 pts)** | `L1 + L2` | `R1 + R2` |

All other buttons (D-pad, analog sticks, face buttons, Start, Select, Home) are ignored.

## 5. Emergency Disarm & Disconnect Handling
- Click **Emergency OFF** (top right) at any time to immediately disarm controllers and revert to Manual Mode.
- If any controller disconnects, loses browser focus, or hits a polling interruption, wireless scoring suspends automatically while preserving current bout scores and match timer state.
