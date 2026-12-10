# Kumite AI Vote camera and replay pilot

AI Vote helps an operator find bursts of motion in local replay. Camera angles are assigned by the operator. The pilot does not recognize athletes, judge WKF scoring criteria, award points, or send data to the scoring engine or spectator display.

## Operator workflow

1. An Admin or Superadmin opens **System Settings** and selects **Enable Kumite Video Review and AI Vote**. The setting is off by default and applies to the current browser profile, including open tabs. Enable it on each tatami PC that needs it.
2. Open **Scoring Management → Video Review → Camera Setup**. Start the first camera to grant permission. Select **Overview**, **AKA**, **AO**, or **Add camera angle**, assign a camera and check its resolution and frame rate. Each angle can keep its own camera running. A successfully started camera is remembered for that angle on the browser. Select **System default** if a remembered device is unavailable.
3. Open a bout in **Scoreboard Control → Video Review** and start the cameras you need. Cameras run independently. Select **AKA** or **AO** for a side-specific view, or switch to another angle. Capture recent action, then use slow motion or the frame controls. Frame stepping is approximate when capture drops frames or uses variable frame timing.
4. Optionally turn **AI Vote** on for the bout. It adds motion markers during the running match clock. Turning it off clears the markers and leaves manual replay available. A new bout, rematch or cleared result resets the review session.
5. Use **Stop camera** for one angle or **Stop all cameras** before leaving the workstation. Closing the dialog keeps capture running. Turning off the feature in System Settings releases the cameras and hides the controls. Silent video stays in browser memory.

## Tatami acceptance checks

- Confirm HTTPS or localhost, camera permissions, framing, reported frame rates and usable sharpness during fast exchanges.
- Start Overview, AKA and AO together, then add another angle. Switch between live views and capture replay from each. Confirm that unplugging one camera does not stop the others and that selecting the same device twice shows an error.
- Confirm that manual replay works with AI Vote off. Turn AI Vote on and off during a running bout, switch bouts, and start a rematch. Check that markers and captured clips stay scoped to their review session.
- Disable the feature from another tab while recording. Confirm that the browser releases the cameras and the menu, bout controls and standalone route no longer expose camera access. Verify that scoring, clickers and spectator display continue working.
- For shadow testing, compare motion markers with independent referee annotations on approved footage. Record missed exchanges and false markers. Evaluating WKF point suggestions requires a separate validated model and referee-labelled footage.
