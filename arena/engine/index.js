/**
 * Yıldız Arena — oyun motoru yardımcıları (tek giriş noktası).
 *
 * Kullanım: `import { createLoop, createRng } from '../../engine/index.js';`
 * three.js bu dosyayla YÜKLENMEZ; yalnız `createThreeStage()` / `loadThree()` çağrılınca tembel yüklenir.
 * Ayrıntılı kılavuz: `arena/engine/README.md`.
 */

export { createLoop } from './loop.js';
export { createRng, randomSeed, mulberry32, hashSeed } from './rng.js';
export { createPool } from './pool.js';
export {
  createPointerTracker,
  PointerTrail,
  segmentCircleHit,
  trailSpeed,
  detectSwipe,
} from './pointer.js';
export { createFpsMonitor } from './fps.js';
export { createAudio, SOUND_NAMES } from './audio.js';
export { createCanvasStage, fitContain } from './canvas2d.js';
export { createThreeStage, loadThree, disposeObject3D } from './three-stage.js';
export { createCanvasTexture, createGradientSky, createConfetti, projectToCss, memorySnapshot } from './three-kit.js';
