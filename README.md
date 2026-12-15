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
| 🤟 ✌️ | Domain Expansion – the room turns into a purple void |
| ✌️ ✊ | Itachi's Crow Substitution – a swarm of crows bursts out, with a Sharingan flash |
| two palms together, then pull apart or thrust forward | Kamehameha blast |

Combos and thresholds are defined in the `COMBOS` array and `updateCharge` in `index.html`.
