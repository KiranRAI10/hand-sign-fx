# Third-party components

This project contains no stock footage, images, fonts or audio. All visual effects are drawn by code and all sounds are
synthesised at run time with the Web Audio API.

Bundled third-party code and models:

| Component | Where | Licence |
|---|---|---|
| `@mediapipe/tasks-vision` 0.10.14 (JS + WASM) | `lib/` | Apache-2.0 (see the package's `package.json`) |
| MediaPipe Gesture Recognizer model | `model/gesture_recognizer.task` | Published by Google; check the model card for current terms |
| MediaPipe Face Landmarker model | `model/face_landmarker.task` | Published by Google; check the model card for current terms |
| MediaPipe Selfie Segmenter model | `model/selfie_segmenter.tflite` | Published by Google; check the model card for current terms |

Optional: the **Crow clip** button lets you play your own green-screen video during the Itachi technique. That clip is never
bundled or uploaded; it stays in your browser (IndexedDB). Only use footage you are licensed to use, for example CC0 clips.
