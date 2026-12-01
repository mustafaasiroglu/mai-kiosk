const INVENTION_POWERS = [
  { id: 'flight', name: 'Uçma', nick: 'Pervane', color: '#81e9dd', glyph: 'M12 5v14M12 12 4 7v5l8 5m0-5 8-5v5l-8 5', desc: 'Çikolata robotun havada sana el sallar.', views: [
    'a high glass-roofed chocolate workshop overlooking rooftops, with honey-colored afternoon light and pale blue sky',
    'a tall chocolate atelier with broad arched windows, hazy lilac dusk and warm pendant lights',
  ] },
  { id: 'gravity', name: 'Yerçekimi kontrolü', nick: 'Yörünge', color: '#c4aaff', glyph: 'M21 12a9 3 0 1 1-18 0 9 3 0 0 1 18 0ZM12 22c3-4 3-16 0-20m0 20c-3-4-3-16 0-20', desc: 'Sen ve küçük nesneler süzülürken robot yerde kalır.', views: [
    'a midnight-blue gravity test hangar with a tiled floor, viewed low from a front corner',
    'a cream-and-indigo circular gravity laboratory with concentric floor markings, viewed at an oblique angle',
  ] },
  { id: 'ice', name: 'Buz', nick: 'Kırağı', color: '#9adaff', glyph: 'M12 3v18M4 7.5l16 9m-16 0 16-9M9 5l3 2 3-2M9 19l3-2 3 2', desc: 'Galata Köprüsü çevresinde karla kaplı bir İstanbul sokağı.', views: [
    'the Eminönü ferry promenade in blue winter daylight, looking diagonally across the water',
    'a Karaköy waterfront street opening onto the Golden Horn at pale winter sunrise',
    'the pedestrian approach from Eminönü just after snowfall at dusk, with amber lamps and a ferry at the quay',
  ] },
];

const INVENTION_STEPS = [
  { key: 'base', options: LAB_BASES, label: 'Ürün kategorisi', question: 'İcadının gövdesi ne olsun?', hint: 'Bir atıştırmalık seç. İcadının şekli, dokusu ve katmanları bu seçimden gelecek.' },
  { key: 'flavor', options: LAB_FLAVORS, label: 'Lezzet', question: 'İcadının lezzeti ne olsun?', hint: 'Yalnızca bir lezzet seç. Gövdedeki dolgu ve ayrıntılar bu tada göre şekillenecek.' },
  { key: 'power', options: INVENTION_POWERS, label: 'Süper güç', question: 'İcadın hangi süper güce sahip olsun?', hint: 'Bir güç seç; fotoğrafın sahnesi ve pozun bu seçime göre değişecek.' },
];
const INVENTION_BODIES = {
  biskuvi: 'a thick round chocolate-coated biscuit sandwich with a pale filling seam and crisp golden crumb visible at the rim',
  gofret: 'a beveled wafer brick with a honeycomb grid and distinctly thin, stacked golden wafer layers',
  bar: 'a dark molded chocolate bar with beveled scored segments and a small cross-section of its filling',
  kek: 'a rounded, softly domed sponge cake with a chocolate cap and visible airy crumb and filling',
};
const INVENTION_FILLINGS = {
  findik: 'toasted hazelnut pieces in nut cream', antep: 'a pistachio-green filling with emerald nut fragments',
  karamel: 'one glossy amber caramel ribbon', hcevizi: 'a white filling with visible shredded coconut',
  cilek: 'pink strawberry filling with tiny strawberry flecks', portakal: 'bright orange zest curls in an amber filling',
  kahve: 'an espresso-colored Turkish coffee layer with fine grounds', tahin: 'a pale tahini layer crossed by dark grape molasses',
  lokum: 'a translucent rose-pink lokum insert', bitter: 'a matte dark cocoa filling with cocoa nibs',
  tuzlu: 'golden caramel with visible sea salt crystals', visne: 'deep-red sour cherry filling with a small fruit piece',
};

function inventionPicks(values) {
  const [base, flavor, power] = INVENTION_STEPS.map(step => byId(step.options, values[step.key]));
  if (!base || !flavor || !power) throw new Error('İcat için bir ürün kategorisi, bir lezzet ve bir süper güç seç.');
  return { base, flavor, power, title: `${flavor.stem} ${power.nick}` };
}
const inventionDetails = ({ base, flavor, power }) => `${base.name} · ${flavor.name} · Süper güç: ${power.name}`;

function inventionView({ base, flavor, power }, variation = 0) {
  return (LAB_BASES.indexOf(base) + LAB_FLAVORS.indexOf(flavor) + variation) % power.views.length;
}

function buildInventionPrompt(design, variation = 0) {
  const { base, flavor, power } = design, view = inventionView(design, variation);
  const personSide = view ? 'right' : 'left', robotSide = view ? 'left' : 'right';
  const setting = power.views[view];
  const scenes = {
    flight: `An airy, waist-up portrait in ${setting}. The inventor stands on the ${personSide} of the frame. The chocolate robot FLIES at upper ${robotSide}, just above the inventor's shoulder line, with clear empty space beneath it. The robot waves its raised open hand toward the inventor; the inventor smiles and turns their eyes up toward it, face visible in three-quarter view. The subjects occupy opposite sides and never overlap. Capture small flight fins and an upward sweep of air, not a held or seated chocolate.`,
    gravity: `A wide, full-body shot in ${setting}. Show the inventor FLOATING with both boots visibly clear of the floor, gently bent knees, face toward camera. A few small objects float separately: a spoon, a small whisk and a few cocoa nibs with clear gaps between them. The chocolate robot stays ON THE FLOOR in the near foreground, with both feet planted and a tight contact shadow beneath them. It calmly looks up at the inventor. Keep the floor plane visible below both subjects so the difference in gravity is unmistakable. The robot and all large fixtures do not float.`,
    ice: `A winter street portrait in Istanbul on ${setting}. Show the actual Galata Bridge as the recognizable low, flat, two-level bridge across the Golden Horn behind them; keep the bridge span, railings and waterfront in focus, not a suspension bridge or Galata Tower in its place. Continuous snow covers the street, curb and rail tops. The inventor wears a winter coat, face clear, and walks with the chocolate robot beside them. Ice crystals grow outward from the robot's hand along the snowy railing. Keep both subjects on the ground, with their own footprints and matching cold light. No factory interior.`,
  };
  return [
    'Create one original cinematic 4:5 photograph, one continuous scene, no panels or collage.',
    scenes[power.id],
    'Use image 1 only as the likeness of the one fully dressed inventor. Preserve facial structure, apparent age, skin tone, hair and glasses if present. Repose the person naturally in this scene; never paste the selfie or reproduce its background.',
    `Create one hand-sized edible chocolate robot. Its body is ${INVENTION_BODIES[base.id]}, with a glossy chocolate finish. Use ${flavor.en} as the only featured flavor. Clearly show ${INVENTION_FILLINGS[flavor.id]} in an exposed section of the body. Give the robot expressive eyes, a little smile and articulated arms. The snack itself is the torso, not a package or something the robot is carrying.`,
    'Image 2 is the official Ülker wordmark. Put it once as a small, legible red-and-white confectionery badge directly on the front of the chocolate torso, below the face and beside the filling. Target about one fifth of the torso width. Keep the torso turned enough toward the camera to read the badge; preserve the exact letterforms, umlaut dots, colors and proportions. Keep it clear of hands, snow and glare. Do not copy the reference background or put the logo on the inventor, a wrapper or the scenery.',
    'Keep the person and the chocolate clear and sharp with natural anatomy and one coherent light direction. No vending machine, borrowed character, unrelated text, or extra brand marks. Leave a quiet bottom margin for the kiosk signature.',
  ].join(' ');
}

function inventionPowerIcon(power) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${power.glyph}"/></svg>`;
}

const inventionSnackGradient = id => `<linearGradient id="${id}snack" x2=".7" y2="1"><stop stop-color="#c98555"/><stop offset=".38" stop-color="#8f4a36"/><stop offset="1" stop-color="#311b30"/></linearGradient>`;

function inventionRobot({ base, flavor, power }, u, transform, arms = 'M-27 6l-19 6-12-13m84 7 15-7 10-15') {
  const bodies = {
    biskuvi: '<ellipse cx="0" cy="0" rx="34" ry="31"/><path d="M-31 10q30 10 62 0" fill="none" stroke-width="5"/>',
    gofret: '<rect x="-32" y="-29" width="64" height="58" rx="11"/><path d="M-28 11h56m-55 7h54M-21-26v11m14-13v13m14-13v13m14-11v11" fill="none" stroke-width="3"/>',
    bar: '<rect x="-30" y="-31" width="60" height="62" rx="8"/><path d="M-25-14h50m-50 24h50M0-27v14M0 10v17" fill="none" stroke-width="3"/>',
    kek: '<path d="M-33 20v-9a33 34 0 0 1 66 0v9q0 11-11 11h-44q-11 0-11-11Z"/><path d="M-29 17q8-10 15 0t14 0t14 0t15 0" fill="none" stroke-width="4"/>',
  };
  return `<g transform="${transform}">
    <path d="${arms}" fill="none" stroke="#ffca8b" stroke-width="6" stroke-linecap="round"/>
    <path d="M-17 23l-2 13h-9m45-13 2 13h9M0-25v-15" fill="none" stroke="#edb57c" stroke-width="5" stroke-linecap="round"/>
    <circle cy="-40" r="5" fill="${power.color}"/>
    <g fill="url(#${u}snack)" stroke="${flavor.color}">${bodies[base.id]}</g>
    <path d="M-20-15q9-9 21-9" stroke="#ffe0a6" stroke-width="3" stroke-linecap="round" opacity=".55" fill="none"/>
    <rect x="-21" y="-12" width="42" height="19" rx="9" fill="#261a30" stroke="#fed69e" stroke-opacity=".65"/>
    <circle cx="-10" cy="-3" r="3" fill="${power.color}"/><circle cx="10" cy="-3" r="3" fill="${power.color}"/>
    <path d="M-3 2q3 3 6 0" fill="none" stroke="${power.color}" stroke-linecap="round"/>
  </g>`;
}

function inventionArt() {
  const u = nextUid('iv');
  const power = INVENTION_POWERS[0];
  const cover = { base: LAB_BASES[0], flavor: LAB_FLAVORS[0], power };
  return `<svg class="invention-machine" xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id="${u}room" cx=".62" cy=".53" r=".72"><stop stop-color="#684160"/><stop offset=".62" stop-color="#231c37"/><stop offset="1" stop-color="#10121f"/></radialGradient>
      <linearGradient id="${u}brass" x2="1" y2="1"><stop stop-color="#ffe2a0"/><stop offset=".28" stop-color="#bc6b52"/><stop offset=".65" stop-color="#4c2940"/><stop offset="1" stop-color="#de9470"/></linearGradient>
      ${inventionSnackGradient(u)}
      <radialGradient id="${u}glow"><stop stop-color="${power.color}" stop-opacity=".85"/><stop offset="1" stop-color="${power.color}" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="480" height="240" fill="url(#${u}room)"/>
    <path d="M0 184h480v56H0Z" fill="#171424" opacity=".8"/>
    <g transform="translate(0 -19)">
      <g fill="none" stroke-linecap="round">
        <path d="M-28 80h59q22 0 22-20V16m-73 172h81q21 0 21-21v-56q0-24 23-24h83m135 47h49q29 0 29-29V68q0-21 25-21h80" stroke="#1b1528" stroke-width="26"/>
        <path d="M-28 76h59q22 0 22-20V16m-73 168h81q21 0 21-21v-56q0-24 23-24h83m135 47h49q29 0 29-29V64q0-21 25-21h80" stroke="url(#${u}brass)" stroke-width="15"/>
        <path d="M3 182h56q21 0 21-21v-49q0-28 25-28h82m136 45h49q29 0 29-29V65q0-22 25-22h53" stroke="${power.color}" stroke-width="2.6" stroke-dasharray="14 12"/>
        <path d="M22 229h410M62 243h354m-109-18 34 25M170 226l-28 24" stroke="#ae7180" opacity=".25"/>
      </g>
      ${[[35, 40, 2], [111, 32, 3], [390, 25, 2], [424, 71, 3], [443, 155, 2], [102, 205, 2]].map(([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${power.color}" opacity=".57"/>`).join('')}
      <ellipse cx="263" cy="225" rx="129" ry="14" fill="#080a14" opacity=".63"/>
      <path d="M178 36l22-9h139l19 18v165l-18 15H178Z" fill="url(#${u}brass)" stroke="#d69470" stroke-width="2"/>
      <rect x="162" y="34" width="179" height="188" rx="18" fill="url(#${u}brass)" stroke="#ffce96" stroke-width="2"/>
      <path d="M174 51q0-7 8-7h139q9 0 9 9v145H174Z" fill="#261b30" opacity=".68"/>
      <rect x="182" y="51" width="138" height="18" rx="7" fill="#211a2d" stroke="#e6a674"/>
      <path d="M201 60h20m10 0h42m10 0h19" stroke="${power.color}" stroke-width="2" stroke-linecap="round"/>
      <rect x="182" y="77" width="101" height="58" rx="7" fill="#151a2b" stroke="#d79e7a" stroke-width="2"/>
      <path d="M187 106h91m-91 22h91" stroke="#bd8170" stroke-opacity=".6"/>
      ${[193, 221, 249].map((sx, i) => `<rect x="${sx}" y="87" width="17" height="14" rx="3" fill="${['#daac75', '#8e5861', '#c88560'][i]}"/><rect x="${sx}" y="112" width="17" height="13" rx="3" fill="${['#874b52', '#d2a16b', '#a3799b'][i]}"/>`).join('')}
      <path d="M186 92l17-10m-15 35 41-35" stroke="#e0e5ff" stroke-opacity=".18" stroke-width="4"/>
      <rect x="291" y="78" width="29" height="57" rx="5" fill="#18182a" stroke="#9e6875"/>
      <rect x="296" y="84" width="19" height="9" rx="2" fill="${power.color}" opacity=".7"/>
      ${[101, 109, 117, 125].map(cy => `<path d="M298 ${cy}h2m5 0h2m5 0h2" stroke="#ffcf9f" stroke-linecap="round" stroke-width="2"/>`).join('')}
      <path d="M197 163q0-15 14-15h81q15 0 15 15v42H197Z" fill="#100f20" stroke="#ffbb82" stroke-width="3"/>
      <path d="M205 192v-26q0-9 9-9h75q9 0 9 9v26" fill="none" stroke="${power.color}" stroke-opacity=".72"/>
      <path d="M196 201h115l13 11q-5 6-11 6H187q-6 0-8-6Z" fill="url(#${u}brass)" stroke="#eeb084"/>
      <ellipse cx="254" cy="190" rx="88" ry="49" fill="url(#${u}glow)" opacity=".57"/>
      ${inventionRobot(cover, u, 'translate(254 183)')}
      <g transform="translate(305 143) scale(.8)" stroke="${power.color}" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${power.glyph}"/></g>
    </g>
  </svg>`;
}

function inventionDemoArt(design, variation = 0) {
  const u = nextUid('iv'), view = inventionView(design, variation);
  const inventor = (transform, coat, floating = false) => `<g transform="${transform}">
    <path d="${floating ? 'M-19 30l-16 42 17 26m34-68 20 46 27 3' : 'M-17 32v83h-12m46-83v83h14'}" fill="none" stroke="#272635" stroke-width="15" stroke-linecap="round"/>
    <path d="M-33 47v-39q1-22 31-26 22 3 33 15l13 17 22-12 5 10-30 20-20-14v29Z" fill="${coat}" stroke="#c1dfe4" stroke-width="2"/>
    <path d="M-23-36q1-25 21-25 24 0 24 26-4 19-20 22-21-2-25-23" fill="#c68e72"/>
    <path d="M-26-33q-7-22 6-29 17-11 36 2 8 5 7 17-13-3-17-12-10 17-32 22" fill="#2f2031"/>
    <path d="M7-36h3m-7 9q6 4 10-1" fill="none" stroke="#402435" stroke-linecap="round" stroke-width="2"/>
    <circle cx="70" cy="7" r="6" fill="#e1ac84"/>
  </g>`;
  let sky, scene;
  if (design.power.id === 'flight') {
    sky = view ? '#42304f' : '#633c40';
    const personX = view ? 355 : 125, robotX = 480 - personX;
    scene = `<path d="M66 421V139a174 116 0 0 1 348 0v282Z" fill="${view ? '#9a82b0' : '#9fc8cf'}" stroke="#e1ab7f" stroke-width="12"/>
      <path d="M72 328l50-28 22 8 45-52 37 36 47-24 47 28 31-35 57 43v117H72Z" fill="#655670"/>
      <path d="M240 30v390M70 213h340" stroke="#f6ca92" stroke-opacity=".7" stroke-width="5"/>
      <path d="M0 473h480v127H0Z" fill="#442a3a"/>
      <path d="M${robotX - 45} 242q56-8 94 18m-72-6q29 0 42 17" fill="none" stroke="#baf8ed" stroke-opacity=".7" stroke-width="4" stroke-linecap="round"/>
      ${inventor(`translate(${personX} 396) scale(${view ? -1.05 : 1.05} 1.05)`, '#bd734e')}
      ${inventionRobot(design, u, `translate(${robotX} 187) rotate(${view ? -12 : 12}) scale(1.13)`)}`;
  } else if (design.power.id === 'gravity') {
    sky = view ? '#484166' : '#242b55';
    scene = `<path d="M0 382h480v218H0Z" fill="#393e61"/>
      <path d="M45 514h390m-377-64h364m-310-68-65 218m321-218 65 218" stroke="#858eaa" stroke-width="2" opacity=".6"/>
      <ellipse cx="174" cy="455" rx="59" ry="10" fill="#23233b"/>
      <ellipse cx="341" cy="495" rx="48" ry="11" fill="#222437"/>
      <path d="M82 220q66-124 258-70T420 332" fill="none" stroke="#aa8cf0" stroke-opacity=".65" stroke-width="3" stroke-dasharray="11 17"/>
      <g fill="#e8cdb5"><rect x="287" y="188" width="13" height="13" rx="3" transform="rotate(22 294 194)"/><circle cx="102" cy="272" r="7"/><rect x="336" y="314" width="11" height="11" rx="2"/><ellipse cx="314" cy="222" rx="6" ry="13" transform="rotate(-35 314 222)"/></g>
      ${inventor('translate(174 240) rotate(-17) scale(1.04)', '#637ac0', true)}
      ${inventionRobot(design, u, 'translate(341 452) scale(1.15)', 'M-27 6l-12 11-2 14m68-25 12 11 2 14')}`;
  } else {
    sky = ['#b2d1e4', '#d2c3d6', '#6e819c'][view];
    scene = `<path d="M0 245l33-24 28 8 30-28 27 10 16-32 12 19 23 10 31 16 32-37 33 20 22-10 17 15 50 7 20-25 26 20 50-16 30 25v85H0Z" fill="#668299"/>
      <path d="M0 273h480v161H0Z" fill="#769eb5"/>
      <path d="M0 265h480v15H0Zm0 22h480v15H0Z" fill="#465a72"/>
      <path d="M0 264h480m-420 4v33m82-33v33m78-33v33m77-33v33m81-33v33m74-33v33" stroke="#e2edf5" stroke-width="4"/>
      <path d="M32 302h14v32H32Zm120 0h14v32h-14Zm120 0h14v32h-14Zm120 0h14v32h-14Z" fill="#4a697e"/>
      <path d="M25 343h93l-11 12H38Z" fill="#e6e9ed"/><path d="M47 333h40v10H47Z" fill="#d0dbe8"/>
      <path d="M0 381q100-15 203 4t277-14v229H0Z" fill="#e4eef4"/>
      <path d="M0 408q108-16 203 7t277-2M70 548l127-115m200 111-100-111" fill="none" stroke="#c6d6e5" stroke-width="4"/>
      <path d="M325 387h13m-7-7v14m39-30v20m-10-10h20m-16-6 12 12m0-12-12 12" stroke="#d7f3ff" stroke-width="3" stroke-linecap="round"/>
      <ellipse cx="144" cy="507" rx="50" ry="10" fill="#a5bbcf"/><ellipse cx="331" cy="514" rx="47" ry="10" fill="#a5bbcf"/>
      ${inventor('translate(144 371) scale(1.12)', '#2f6d84')}
      ${inventionRobot(design, u, 'translate(331 471) scale(1.17)')}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600" aria-hidden="true"><defs>${inventionSnackGradient(u)}</defs><rect width="480" height="600" fill="${sky}"/>${scene}</svg>`;
}

const inventionDemoUrl = (design, variation) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(inventionDemoArt(design, variation));

const INVENTION_DEMO_NOTE = 'Demo: Sabit örnek gösteriliyor; seçimlerin bu görseli değiştirmez.';

const Invention = {
  async generate(values, { signal, onConnectionReady, fast = false, variation = 0 } = {}) {
    const design = inventionPicks(values);
    signal?.throwIfAborted();
    let raw;
    if (API.live) {
      if (!values.photo) throw new Error('Üretim için fotoğraf çek ve onayla.');
      const { w, h } = CONFIG.ai.photoSize;
      let reference;
      try {
        reference = dataUrlToBlob(await resizeDataUrl(values.photo, w, h));
        if (!reference.size) throw new Error('Fotoğraf verisi boş.');
      } catch (error) {
        throw new Error('Referans fotoğraf hazırlanamadı; Foundry’ye istek gönderilmedi. Fotoğrafı yeniden çek.', { cause: error });
      }
      let wordmark;
      try { wordmark = await packagingLogoReference(); }
      catch (error) { throw new Error('Ülker logosu hazırlanamadı; Foundry’ye istek gönderilmedi.', { cause: error }); }
      signal?.throwIfAborted();
      raw = await MAI.edit(buildInventionPrompt(design, variation), [reference, wordmark], signal, { preparePhoto: true, retryThrottled: true, onConnectionReady });
    } else {
      if (!fast) await API.wait(1600);
      const image = await SavedSamples.image('invention', signal, { optional: true });
      if (image) {
        await loadImage(image);
        signal?.throwIfAborted();
        return { design, image, savedDemo: true };
      }
      raw = inventionDemoUrl(design, variation);
    }
    signal?.throwIfAborted();
    const image = await composePhoto(raw);
    signal?.throwIfAborted();
    return { design, image };
  },
};

function inventionRedirect(limit = INVENTION_STEPS.length) {
  const missing = INVENTION_STEPS.slice(0, limit).find(step => !byId(step.options, STATE.invention[step.key]));
  return missing ? `invention.${missing.key}` : null;
}

function inventionChoiceArt(step, option) {
  return step.key === 'base' ? baseArt(option.id) : step.key === 'flavor' ? flavorArt(option) : inventionPowerIcon(option);
}

INVENTION_STEPS.forEach((step, index) => {
  const back = index ? `invention.${INVENTION_STEPS[index - 1].key}` : 'home';
  const next = `invention.${INVENTION_STEPS[index + 1]?.key || 'camera'}`;
  SCREENS[`invention.${step.key}`] = {
    exp: 'invention', step: index + 1, title: step.label,
    guard: () => inventionRedirect(index),
    render() {
      const selected = STATE.invention[step.key];
      return `<div class="scr-head invention-head">
        <div class="eyebrow acc rise">Adım ${index + 1} · ${esc(step.label)}</div>
        <h2 class="rise" style="--i:1">${esc(step.question)}</h2>
        <p class="lead rise" style="--i:2">${esc(step.hint)}</p>
      </div>
      <div class="invention-grid invention-grid-${step.key}">
        ${step.options.map((option, i) => `<button type="button" class="choice invention-option rise${selected === option.id ? ' is-selected' : ''}" style="--i:${3 + i % 4};--option-color:${option.color || '#efad7f'}" data-invention-choice="${option.id}" aria-pressed="${selected === option.id}">
          <span class="check">${icon('check')}</span><span class="invention-choice-art">${inventionChoiceArt(step, option)}</span>
          <strong>${esc(option.name)}</strong>${option.desc ? `<small>${esc(option.desc)}</small>` : ''}
        </button>`).join('')}
      </div>
      <div class="scr-foot between">
        <button type="button" class="btn btn-glass" data-act="invention-back">Geri</button>
        <button type="button" class="btn btn-lg btn-primary" data-act="invention-next"${byId(step.options, selected) ? '' : ' disabled'}>${step.key === 'power' ? 'Fotoğraf adımına geç' : 'Devam et'} ${icon('arrowRight')}</button>
      </div>`;
    },
    mount(el, ctx) {
      const buttons = $$('[data-invention-choice]', el), proceed = $('[data-act="invention-next"]', el);
      el.addEventListener('click', event => {
        if (!ctx.alive) return;
        const choice = event.target.closest('[data-invention-choice]');
        if (choice && byId(step.options, choice.dataset.inventionChoice)) {
          STATE.invention[step.key] = choice.dataset.inventionChoice;
          buttons.forEach(button => {
            button.classList.toggle('is-selected', button === choice);
            button.setAttribute('aria-pressed', String(button === choice));
          });
          proceed.disabled = false;
          Sound.select();
          return;
        }
        const action = event.target.closest('[data-act]')?.dataset.act;
        if (action === 'invention-back') {
          Sound.tap();
          if (index) App.go(back);
          else App.home();
        }
        if (action === 'invention-next' && !proceed.disabled) { Sound.tap(); App.go(next); }
      });
    },
  };
});

SCREENS['invention.camera'] = createCameraScreen('invention');
const inventionStages = power => ['Çektiğin poz hazırlanıyor', 'İcadın gövdesi tasarlanıyor', `${power.name} sahnesi kuruluyor`, 'Son rötuşlar yapılıyor'];

SCREENS['invention.gen'] = {
  exp: 'invention', step: 5, noIdle: true, title: 'İcat hazırlanıyor',
  guard: () => inventionRedirect() || (API.live && !STATE.invention.photo ? 'invention.camera' : null),
  render(ctx) {
    const picks = inventionPicks(STATE.invention);
    ctx.tips = tipsFor('invention');
    return genViewHTML({
      stages: inventionStages(picks.power), etaSec: API.live ? 20 : 2, tips: ctx.tips,
      preparingTitle: API.live ? PHOTO_CONNECTION_LABEL : '',
    });
  },
  mount(el, ctx) {
    const state = STATE.invention, design = inventionPicks(state), { power } = design;
    const controller = new AbortController();
    let connecting = API.live;
    ctx.cleanup(() => controller.abort());
    ParticlePortrait($('.gen-canvas', el), ctx, {
      src: state.photo || inventionDemoUrl(design, state.variation), palette: [power.color, design.flavor.color, '#8b5cf6', '#ff9a3c'],
    });
    runGenView(el, ctx, {
      stages: inventionStages(power), estimateMs: API.live ? 20000 : 1600, tipsCount: ctx.tips.length,
      onRetry: () => App.go('invention.gen'), finishDelayMs: 0,
      isPreparing: connecting ? () => connecting : undefined,
      task: () => Invention.generate(state, {
        signal: controller.signal, variation: state.variation, onConnectionReady: () => { connecting = false; },
      }),
    }).then(result => {
      if (!ctx.alive) return;
      state.result = result;
      App.go('invention.result');
    }, () => { /* runGenView displays the failure. */ });
  },
};

SCREENS['invention.result'] = {
  exp: 'invention', step: 5, title: 'İcat sonucu',
  guard: () => STATE.invention.result ? null : 'invention.base',
  render() {
    const { image, design, savedDemo } = STATE.invention.result;
    return resultViewHTML({
      img: image, alt: savedDemo ? 'Kayıtlı atıştırmalık icadı örneği' : `${design.title} adlı atıştırmalık icadı`, step: 5, showShare: API.live,
      demoNote: savedDemo ? INVENTION_DEMO_NOTE : 'Demo: Seçimlerine göre çizilen temsili sahne. Kamera kullanılmadı; kişisel portre üretilmedi.',
      title: esc(savedDemo ? `${EXPS.invention.name} · Demo` : design.title), text: savedDemo ? 'Kayıtlı örnek çıktı' : esc(inventionDetails(design)),
    });
  },
  mount(el, ctx) {
    const state = STATE.invention, { image, design } = state.result;
    mountResult(el, ctx, {
      exp: 'invention', img: image, colors: [design.power.color, design.flavor.color, '#ffd39a'], showShare: API.live,
      onRegen: () => { state.variation = (state.variation || 0) + 1; App.go('invention.gen'); },
    });
  },
};
