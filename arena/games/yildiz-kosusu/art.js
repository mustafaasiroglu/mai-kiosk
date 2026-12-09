/**
 * Yıldız Koşusu — prosedürel 2B çizimler (Canvas 2D; bir kez çizilip doku olur, `three-kit.createCanvasTexture`).
 * Dosya / indirilmiş varlık yok; hepsi burada çizilir. Kare başına çağrılmaz.
 */

/** Yumuşak ışık lekesi (beyaz; malzeme rengiyle boyanır): hale, aura, yıldız parıltısı. */
export function drawGlow(ctx, w, h) {
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Sahte gölge diski. */
export function drawShadow(ctx, w, h) {
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(0,0,0,.62)');
  g.addColorStop(0.55, 'rgba(0,0,0,.3)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Altıgen katmanlı kalkan deseni (beyaz çizgiler, saydam zemin). */
export function drawHex(ctx, w, h) {
  ctx.clearRect(0, 0, w, h);
  const r = w / 16;
  const dx = r * Math.sqrt(3);
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    ctx.strokeStyle = pass ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.35)';
    ctx.lineWidth = pass ? Math.max(1.5, r * 0.09) : Math.max(4, r * 0.32);
    for (let row = -1; row * r * 1.5 < h + r; row++) {
      for (let col = -1; col * dx < w + dx; col++) {
        const cx = col * dx + (row % 2 ? dx / 2 : 0);
        const cy = row * r * 1.5;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = Math.PI / 6 + (k * Math.PI) / 3;
          const x = cx + r * 0.92 * Math.cos(a);
          const y = cy + r * 0.92 * Math.sin(a);
          if (k) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  }
}

/** Kristal duvar: açılı yüzeyler + parlak kenar (renk + ışıma haritası; malzeme rengiyle boyanır). */
export function drawCrystal(ctx, w, h) {
  ctx.fillStyle = 'rgb(70,70,70)';
  ctx.fillRect(0, 0, w, h);
  const facets = [
    [[0, 0], [w * 0.55, 0], [w * 0.3, h * 0.45], [0, h * 0.3]],
    [[w * 0.55, 0], [w, 0], [w, h * 0.35], [w * 0.62, h * 0.52], [w * 0.3, h * 0.45]],
    [[0, h * 0.3], [w * 0.3, h * 0.45], [w * 0.45, h], [0, h]],
    [[w * 0.3, h * 0.45], [w * 0.62, h * 0.52], [w * 0.8, h], [w * 0.45, h]],
    [[w * 0.62, h * 0.52], [w, h * 0.35], [w, h], [w * 0.8, h]],
  ];
  const shades = [150, 105, 120, 170, 95];
  facets.forEach((f, i) => {
    ctx.beginPath();
    f.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    const s = shades[i];
    ctx.fillStyle = `rgb(${s},${s},${s})`;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = Math.max(1, w / 90);
    ctx.stroke();
  });
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(3, w / 22);
  ctx.strokeRect(0, 0, w, h);
}

/** Gezgin blok: yana bakan ok desenleri (‹ ›) + kenar. */
export function drawChevrons(ctx, w, h) {
  ctx.fillStyle = 'rgb(90,90,90)';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, w / 14);
  const cy = h / 2;
  const s = h * 0.22;
  for (const [cx, dir] of [[w * 0.22, -1], [w * 0.4, -1], [w * 0.6, 1], [w * 0.78, 1]]) {
    ctx.beginPath();
    ctx.moveTo(cx - dir * s * 0.5, cy - s);
    ctx.lineTo(cx + dir * s * 0.5, cy);
    ctx.lineTo(cx - dir * s * 0.5, cy + s);
    ctx.stroke();
  }
  ctx.lineWidth = Math.max(3, w / 20);
  ctx.strokeRect(0, 0, w, h);
}

/** Yatay yumuşak ışık çubuğu (kiriş halesi, boşluk kenarı). */
export function drawBar(ctx, w, h) {
  ctx.clearRect(0, 0, w, h);
  const gy = ctx.createLinearGradient(0, 0, 0, h);
  gy.addColorStop(0, 'rgba(255,255,255,0)');
  gy.addColorStop(0.5, 'rgba(255,255,255,1)');
  gy.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gy;
  ctx.fillRect(0, 0, w, h);
  // Uçlara doğru sönüm
  ctx.globalCompositeOperation = 'destination-in';
  const gx = ctx.createLinearGradient(0, 0, w, 0);
  gx.addColorStop(0, 'rgba(0,0,0,0)');
  gx.addColorStop(0.12, 'rgba(0,0,0,1)');
  gx.addColorStop(0.88, 'rgba(0,0,0,1)');
  gx.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gx;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
}

/** Hız çizgisi (dikey ince, ortası parlak). */
export function drawStreak(ctx, w, h) {
  ctx.clearRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(w * 0.25, 0, w * 0.5, h);
}

/** Bulutsu (nebula) lekesi: birkaç yumuşak leke, tek renk (malzemeyle boyanır). */
export function drawNebula(ctx, w, h, next = Math.random) {
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 9; i++) {
    const x = w * (0.2 + next() * 0.6);
    const y = h * (0.25 + next() * 0.5);
    const r = w * (0.12 + next() * 0.26);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = 0.14 + next() * 0.18;
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

/**
 * İpucu glifi levhası (spec 03 §3): koyu cam zemin + vurgu kenarı + büyük beyaz metin ("← → kaydır" …).
 * @param {{ acc1: string, acc2: string }} colors
 */
export function drawHint(ctx, w, h, text, colors) {
  ctx.clearRect(0, 0, w, h);
  const r = h * 0.32;
  const pad = h * 0.08;
  ctx.beginPath();
  ctx.moveTo(pad + r, pad);
  ctx.lineTo(w - pad - r, pad);
  ctx.quadraticCurveTo(w - pad, pad, w - pad, pad + r);
  ctx.lineTo(w - pad, h - pad - r);
  ctx.quadraticCurveTo(w - pad, h - pad, w - pad - r, h - pad);
  ctx.lineTo(pad + r, h - pad);
  ctx.quadraticCurveTo(pad, h - pad, pad, h - pad - r);
  ctx.lineTo(pad, pad + r);
  ctx.quadraticCurveTo(pad, pad, pad + r, pad);
  ctx.closePath();
  ctx.fillStyle = 'rgba(10,12,30,.62)';
  ctx.fill();
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, colors.acc1);
  grad.addColorStop(1, colors.acc2);
  ctx.strokeStyle = grad;
  ctx.lineWidth = h * 0.05;
  ctx.shadowColor = colors.acc1;
  ctx.shadowBlur = h * 0.12;
  ctx.stroke();
  ctx.shadowBlur = h * 0.1;
  ctx.shadowColor = colors.acc1;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${Math.round(h * 0.46)}px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(text, w / 2, h / 2 + h * 0.02);
  ctx.shadowBlur = 0;
}
