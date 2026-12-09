/** Test oyunu lobi önizlemesi (K-52 örneği): sessiz, 30 FPS, ürün renklerinde nabız atan halkalar. */
import { createLoop, createCanvasStage, createRng } from '../../engine/index.js';

export default {
  mount(container, props) {
    const stage = createCanvasStage(container, { perfMode: props.perfMode });
    const rng = createRng(props.seed >>> 0);
    const colors = (props.products || []).map((p) => p.color).filter(Boolean);
    const rings = Array.from({ length: 6 }, (_, i) => ({ x: 260 + i * 280, y: 380 + rng.float() * 320, t: rng.float() * 2, c: colors[i % Math.max(1, colors.length)] || '#22D3EE' }));
    let time = 0;
    const loop = createLoop({
      maxFps: props.maxFps || 30,
      update(dt) { time += dt; },
      render() {
        const { ctx } = stage;
        ctx.clearRect(0, 0, stage.width, stage.height);
        for (const r of rings) {
          const k = ((time + r.t) % 2) / 2;
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = r.c;
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.arc(r.x, r.y, 40 + k * 140, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      },
    });
    return {
      start() { loop.start(); },
      pause() { loop.pause(); },
      resume() { loop.resume(); },
      destroy() { loop.destroy(); stage.destroy(); container.innerHTML = ''; },
    };
  },
};
