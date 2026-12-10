# Kumite AI Vote camera and replay pilot

This pilot adds no input to the WKF scoring engine, judge clickers, spectator view, coach challenge system, or official results. **AI Vote is advisory only. The pilot marks bursts of visible motion, not scoring decisions.**

## Operator workflow

1. Open **Scoring Management → Video Review → Camera Setup**. Connect a UVC camera to the tatami PC. Start the camera to grant access and check the actual resolution and frame rate. After granting access, stop the camera to pick another available device.
2. Open the fight's **Scoreboard Control → Video Review**. Start the camera separately on this screen. Closing the review panel leaves the camera running; the header shows **Camera on**. Use **Stop camera** to release it. Camera frames are silent, stay in browser memory, and are not uploaded or persisted.
3. Leave **AI Vote** off if you only want manual replay. Turn it on per bout to mark bursts of motion during the running match clock. Use **Replay recent action** for a short clip, then slow down, step through frames, or seek to a motion marker. Frame stepping uses the camera's reported frame interval and is approximate if capture has dropped frames or uses variable frame timing.
4. Switching off immediately stops new motion analysis and clears the existing marks; manual replay works as long as the camera remains on. Switching to a different bout, clearing the result, or starting a rematch resets the switch and releases the camera. The pilot is not an official review log.

## Acceptance checks on the actual tatami PC

- Confirm HTTPS (or localhost), permission granted, the correct camera, view of the whole mat, and usable sharpness during fast exchanges.
- Test default Off, On, Off during a running bout, a second bout, and rematch. Test that an unauthorized viewer sees no camera controls.
- Test replay while AI Vote is off and while it is on. Check normal and half speed and frame stepping. Unplug the camera and deny camera permission; verify scoring and clickers still work.
- Verify neither video nor motion markers reach the spectator screen. Closing the panel should not turn recording off; stop the camera and verify the browser releases the device.
- Compare referee-labelled clips and score-detection performance on held-out events before adding point suggestions. Motion marks do not distinguish AKA/AO, identify a legal technique, detect contact, or determine Yuko, Waza-ari, or Ippon. Obtain appropriate permissions for any footage used in model development.
