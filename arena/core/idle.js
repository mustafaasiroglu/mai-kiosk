/** Arena boşta kalma sayaçları (spec 01 §8): ekrana göre 45 / 90 / 30 sn. Global `Idle` Arena ekranlarını `noIdle` ile atlar. */
export function watchIdle(ctx, seconds, onIdle, { root = globalThis.window, onTick } = {}) {
  let last = Date.now();
  const reset = () => { last = Date.now(); };
  const events = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
  events.forEach((ev) => root.addEventListener(ev, reset, { capture: true, passive: true }));
  ctx.cleanup(() => events.forEach((ev) => root.removeEventListener(ev, reset, { capture: true })));
  ctx.interval(() => {
    const left = seconds - (Date.now() - last) / 1000;
    onTick?.(Math.max(0, left));
    if (left <= 0) { reset(); onIdle(); }
  }, 250);
  return { reset, get left() { return Math.max(0, seconds - (Date.now() - last) / 1000); } };
}
