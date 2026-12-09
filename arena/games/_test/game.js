/** Test oyunu bileşeni — sözleşme örneği (ArenaGameComponent). */
export default {
  mount(container, props) {
    const { hud, onScore, onFinish, reportInput } = props;
    const total = props.config.durationMs || 10000;
    const windowMs = props.config.streakWindowMs || 450;
    container.innerHTML = `<div class="arena-test-game"><div class="arena-test-target" aria-hidden="true"><span></span></div><p class="arena-test-hint">Dokun!</p></div>`;
    const target = container.querySelector('.arena-test-target');
    const box = hud.scoreBox({ unit: 'puan' });
    const ring = hud.timerRing({ totalMs: total });
    let running = false, done = false, taps = 0, streak = 0, best = 0, last = -1e9, t0 = 0, wall0 = 0, pausedAt = 0, raf = 0;

    const elapsed = () => (pausedAt || performance.now()) - t0;
    const tick = () => {
      const left = total - elapsed();
      ring.set(left);
      if (left <= 0) { finish(); return; }
      raf = requestAnimationFrame(tick);
    };
    // durationMs duvar saatidir (start → bitiş, duraklama dahil): sunucunun ±5 sn denetimi böyle ölçer (K-64, PT-03).
    function finish() {
      if (done) return;
      const durationMs = performance.now() - wall0;
      done = true; running = false;
      cancelAnimationFrame(raf);
      onFinish({ score: taps, tieBreaker: best, durationMs: Math.max(1000, Math.round(durationMs)), stats: { taps, bestStreak: best, durationMs: Math.round(durationMs) } });
    }
    function down(e) {
      if (!running) return;
      e.preventDefault();
      reportInput?.(true);
      const now = performance.now();
      streak = now - last <= windowMs ? streak + 1 : 1;
      last = now;
      best = Math.max(best, streak);
      taps++;
      box.set(taps);
      onScore?.(taps);
      const r = container.getBoundingClientRect();
      hud.float(e.clientX - r.left, e.clientY - r.top, streak >= 5 ? `SERİ x${streak}!` : '+1', { kind: streak >= 5 ? 'combo' : 'score' });
      target.classList.remove('is-hit'); void target.offsetWidth; target.classList.add('is-hit');
    }
    container.addEventListener('pointerdown', down);
    return {
      start() { running = true; t0 = wall0 = performance.now(); raf = requestAnimationFrame(tick); },
      end(reason) { if (reason === 'inactive') finish(); else { done = true; running = false; cancelAnimationFrame(raf); } },
      pause() { if (!running || pausedAt) return; pausedAt = performance.now(); cancelAnimationFrame(raf); },
      resume() { if (!pausedAt) return; t0 += performance.now() - pausedAt; pausedAt = 0; if (running) raf = requestAnimationFrame(tick); },
      destroy() { running = false; done = true; cancelAnimationFrame(raf); container.removeEventListener('pointerdown', down); container.innerHTML = ''; },
    };
  },
};
