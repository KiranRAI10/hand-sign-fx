# Hand Sign FX

Show a hand sign to your webcam and get particle effects. Runs fully in the browser with MediaPipe; video never leaves your device.

## Run
```bash
python3 -m http.server 8000
```
Open http://localhost:8000 and click **Start camera** (needs localhost or https).

## Signs
Open palm: energy burst. Fist: fire. Victory: lightning. Point up: light trail. Thumb up: confetti. I love you: hearts. Thumb down: dark smoke.

## Anime techniques (hold each sign ~0.2s, within 3.5s of each other)
| Combo | Technique |
|---|---|
| ✋ ✊ ✋ | Rasengan – spinning chakra sphere that follows your palm |
| ☝️ ✋ | Chidori – crackling lightning on your hand |
| ✊ ✌️ ✋ | Fireball Jutsu – fireball flies at the camera and explodes |
| 👎 ✊ | Amaterasu – black flames on your hand |
| 🤟 ✌️ (or 👍 ✌️) | Domain Expansion – the room turns into a purple void |
| ✌️ ✊ | Itachi's Crow Substitution – your body dissolves from the edges into a flock of crows (with ember edge, smoke, motion-blurred wing-flapping crows, synthesised caws and wing beats), you vanish from the camera, then fade back |
| two palms together, then pull apart or thrust forward | Kamehameha blast |

Combos and thresholds are defined in the `COMBOS` array and `updateCharge` in `index.html`.

Notes
- Combos tolerate one stray sign between steps, because the recogniser often flickers between signs while your hand moves.
- The vanish effect learns the empty background while the app runs (it uses MediaPipe's selfie segmenter). For the cleanest result, start the app with you out of frame or move around for a second; areas it has never seen behind you are filled in by blending the surroundings.

## Optional: your own green-screen crow clip
Click **🐦 Crow clip** (bottom right) or drop a video onto the page, and pick how its background is removed
(green screen, blue screen, dark-on-white, or bright-on-black). It plays, keyed, during the Itachi technique and is remembered
in your browser. See `NOTICE.md` – use only clips you have the right to use. Press **M** to mute sound.
