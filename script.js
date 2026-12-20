(() => {
  const TAU = Math.PI * 2;

  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d", { alpha: false });

  const dedicationEl = document.getElementById("dedication");
  const replayBtn = document.getElementById("replay-btn");
  const toggleSpinBtn = document.getElementById("toggle-spin");
  const toggleScanlinesBtn = document.getElementById("toggle-scanlines");
  const toggleSwayBtn = document.getElementById("toggle-sway");
  const pulseBtn = document.getElementById("pulse-btn");

  const state = {
    scanlines: true,
    autoSway: true,
    autoSpin: false,
    introDuration: 4.4,
    introStart: performance.now(),
    pointerX: 0,
    pointerY: 0,
    pointerActive: false,
    smoothX: 0,
    smoothY: 0,
    dragYaw: 0,
    dragPitch: 0,
    velYaw: 0,
    velPitch: 0,
    isDragging: false,
    dragMoved: false,
    downX: 0,
    downY: 0,
    lastDragX: 0,
    lastDragY: 0,
    pulseEnergy: 0,
  };

  replayBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.introStart = performance.now();
    if (dedicationEl) dedicationEl.classList.remove("visible");
  });

  toggleSpinBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.autoSpin = !state.autoSpin;
    toggleSpinBtn.classList.toggle("active", state.autoSpin);
  });

  toggleScanlinesBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.scanlines = !state.scanlines;
    toggleScanlinesBtn.classList.toggle("active", state.scanlines);
  });

  toggleSwayBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.autoSway = !state.autoSway;
    toggleSwayBtn.classList.toggle("active", state.autoSway);
  });

  function triggerPulse(normX = 0.5, normY = 0.5) {
    state.pulseEnergy = 1.0;
    spawnBurstSparkles(normX, normY, 16);
    if (window.location.protocol.startsWith("http")) {
      fetch("/api/pulse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ x: normX, y: normY }),
      }).catch(() => {});
    }
  }

  pulseBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    triggerPulse(0.5, 0.48);
  });

  // Load config from Python backend if served over HTTP
  if (window.location.protocol.startsWith("http")) {
    fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg) return;
        if (typeof cfg.intro_duration === "number") {
          state.introDuration = cfg.intro_duration;
        }
        if (typeof cfg.scanlines === "boolean") {
          state.scanlines = cfg.scanlines;
          toggleScanlinesBtn.classList.toggle("active", state.scanlines);
        }
        if (typeof cfg.auto_sway === "boolean") {
          state.autoSway = cfg.auto_sway;
          toggleSwayBtn.classList.toggle("active", state.autoSway);
        }
      })
      .catch(() => {});
  }

  function createRng(seed = 42) {
    let s = seed >>> 0;
    return () => {
      s = (1664525 * s + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  const rng = createRng(42);

  function smoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  function norm3(v) {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  }

  function cross3(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  }

  function orientBasis(forward) {
    const f = norm3(forward);
    let up = [0, 1, 0];
    if (Math.abs(f[0] * up[0] + f[1] * up[1] + f[2] * up[2]) > 0.98) {
      up = [1, 0, 0];
    }
    const r = norm3(cross3(up, f));
    const u = cross3(f, r);
    return [r, u, f];
  }

  function toWorld(localPt, basis, center) {
    const [r, u, f] = basis;
    return [
      localPt[0] * r[0] + localPt[1] * u[0] + localPt[2] * f[0] + center[0],
      localPt[0] * r[1] + localPt[1] * u[1] + localPt[2] * f[1] + center[1],
      localPt[0] * r[2] + localPt[1] * u[2] + localPt[2] * f[2] + center[2],
    ];
  }

  // Point cloud storage: closed (bud/root) -> open (bloomed), plus birth & bloom window
  const rawClosed = [];
  const rawOpen = [];
  const rawCols = [];
  const rawBirth = [];
  const rawBloomStart = [];
  const rawBloomEnd = [];

  function pushPoint(closedPt, openPt, col, birth, bloomStart, bloomEnd) {
    rawClosed.push(closedPt[0], closedPt[1], closedPt[2]);
    rawOpen.push(openPt[0], openPt[1], openPt[2]);
    rawCols.push(
      Math.max(0, Math.min(255, Math.round(col[0] * 255))),
      Math.max(0, Math.min(255, Math.round(col[1] * 255))),
      Math.max(0, Math.min(255, Math.round(col[2] * 255)))
    );
    rawBirth.push(birth);
    rawBloomStart.push(bloomStart);
    rawBloomEnd.push(bloomEnd);
  }

  function addLilyFlower(scale, center, forward, roll, bloomDelay) {
    const basis = orientBasis(forward);
    const nU = 54;
    const nV = 26;
    const bStart = 0.42 + bloomDelay;
    const bEnd = Math.min(0.98, bStart + 0.36);

    for (let idx = 0; idx < 6; idx++) {
      const isInner = idx % 2 === 1;
      const phi = idx * (TAU / 6) + roll;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const widthScale = isInner ? 0.25 : 0.29;
      const lengthScale = (isInner ? 0.95 : 1.05) * scale;

      for (let iu = 0; iu < nU; iu++) {
        const u0 = iu / (nU - 1);
        for (let iv = 0; iv < nV; iv++) {
          const v0 = -1 + (2 * iv) / (nV - 1);
          const u = Math.max(0, Math.min(1, u0 + (rng() - 0.5) * 0.016));
          const v = Math.max(-1, Math.min(1, v0 + (rng() - 0.5) * 0.05));

          const env = Math.sin(Math.PI * Math.pow(u, 0.68)) * (1 - 0.16 * u);
          const ruffle = 0.035 * Math.sin(u * 14 + idx) * Math.pow(Math.abs(v), 1.4);
          const halfW = widthScale * scale * env;

          // Open petal position
          const px = u * lengthScale;
          const py = v * halfW;
          const recurve = Math.max(0, u - 0.55);
          const pz =
            0.36 * scale * Math.pow(u, 1.15) -
            0.42 * scale * recurve * recurve * 3.2 +
            (isInner ? 0.07 * scale * u : 0) +
            ruffle * scale -
            0.08 * scale * v * v * Math.sin(Math.PI * u);

          const openLocal = [px * cp - py * sp, px * sp + py * cp, pz];
          const openWorld = toWorld(openLocal, basis, center);

          // Closed bud position (petals folded tightly forward along +Z)
          const cRad = 0.18 * scale * Math.sin(Math.PI * Math.pow(u, 0.78));
          const cx = cRad + 0.02 * scale;
          const cy = v * halfW * 0.42;
          const cz = 0.92 * scale * u;
          const closedLocal = [cx * cp - cy * sp, cx * sp + cy * cp, cz];
          const closedWorld = toWorld(closedLocal, basis, center);

          const throat = Math.exp(-Math.pow(u / 0.24, 2));
          const midrib = Math.exp(-Math.pow(v / 0.13, 2)) * (1 - 0.45 * u);
          const rim = smoothstep(0.68, 1.0, Math.abs(v)) * (1 - 0.25 * u);
          const tipGlow = smoothstep(0.82, 1.0, u) * 0.25;
          const speckle = u > 0.14 && u < 0.58 && Math.abs(v) < 0.65 && rng() < 0.05;

          let r = 0.84;
          let g = 0.24;
          let b = 0.49;

          const rimM = 0.45 * rim;
          r = r * (1 - rimM) + 1.0 * rimM;
          g = g * (1 - rimM) + 0.72 * rimM;
          b = b * (1 - rimM) + 0.86 * rimM;

          const midM = 0.55 * midrib;
          r = r * (1 - midM) + 1.0 * midM;
          g = g * (1 - midM) + 0.96 * midM;
          b = b * (1 - midM) + 0.98 * midM;

          const thrM = 0.82 * throat;
          r = r * (1 - thrM) + 1.0 * thrM;
          g = g * (1 - thrM) + 0.96 * thrM;
          b = b * (1 - thrM) + 0.98 * thrM;

          r = Math.min(1, r + tipGlow);
          g = Math.min(1, g + 0.72 * tipGlow);
          b = Math.min(1, b + 0.86 * tipGlow);

          if (speckle) {
            r *= 0.42;
            g *= 0.42;
            b *= 0.42;
          }

          const birth = bStart - 0.08 + u * 0.12;
          pushPoint(closedWorld, openWorld, [r, g, b], birth, bStart, bEnd);
        }
      }
    }

    // 6 Stamens + Anthers
    for (let idx = 0; idx < 6; idx++) {
      const phi = idx * (TAU / 6) + 0.22 + roll;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      let lastOpen = [0, 0, 0];
      let lastClosed = [0, 0, 0];
      for (let i = 0; i < 22; i++) {
        const t = 0.05 + (0.95 * i) / 21;
        const sr = 0.14 * scale * Math.sin(t * 1.4) + 0.24 * scale * t;
        const sz = 0.62 * scale * Math.pow(t, 0.85);
        lastOpen = [sr * cp, sr * sp, sz];
        lastClosed = [sr * 0.25 * cp, sr * 0.25 * sp, sz * 0.9];
        pushPoint(
          toWorld(lastClosed, basis, center),
          toWorld(lastOpen, basis, center),
          [0.92, 0.98, 0.84],
          bStart + 0.05,
          bStart,
          bEnd
        );
      }
      for (let a = 0; a < 22; a++) {
        const ox = (rng() - 0.5) * 0.065 * scale;
        const oy = (rng() - 0.5) * 0.036 * scale;
        const oz = (rng() - 0.5) * 0.036 * scale;
        pushPoint(
          toWorld([lastClosed[0] + ox * 0.3, lastClosed[1] + oy * 0.3, lastClosed[2] + oz], basis, center),
          toWorld([lastOpen[0] + ox, lastOpen[1] + oy, lastOpen[2] + oz], basis, center),
          [1.0, 0.68, 0.24],
          bStart + 0.10,
          bStart,
          bEnd
        );
      }
    }

    // Central pistil
    for (let i = 0; i < 24; i++) {
      const pz = 0.06 + (0.66 * scale * i) / 23;
      const wp = toWorld([0.02 * scale * Math.sin(pz * 3), 0, pz], basis, center);
      pushPoint(wp, wp, [0.85, 1.0, 0.82], bStart + 0.04, bStart, bEnd);
    }
  }

  function addLilyBud(scale, center, forward, birthStart) {
    const basis = orientBasis(forward);
    const nU = 38;
    const nT = 30;
    for (let iu = 0; iu < nU; iu++) {
      const u0 = iu / (nU - 1);
      for (let it = 0; it < nT; it++) {
        const t0 = (TAU * it) / nT;
        const u = Math.max(0, Math.min(1, u0 + (rng() - 0.5) * 0.02));
        const th = t0 + (rng() - 0.5) * 0.1;
        const ridge = 1 + 0.08 * Math.cos(3 * th);
        const rad = 0.25 * scale * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.78))), 0.85) * ridge;
        const world = toWorld([rad * Math.cos(th), rad * Math.sin(th), 0.92 * scale * u], basis, center);
        const budBase = toWorld([0, 0, 0], basis, center);

        const ridgeHi = Math.pow(Math.max(0, 0.5 + 0.5 * Math.cos(3 * th)), 2);
        const baseMix = Math.exp(-Math.pow(u / 0.18, 2));
        let r = 0.82 * (1 - 0.6 * ridgeHi) + 1.0 * (0.6 * ridgeHi);
        let g = 0.30 * (1 - 0.6 * ridgeHi) + 0.86 * (0.6 * ridgeHi);
        let b = 0.54 * (1 - 0.6 * ridgeHi) + 0.94 * (0.6 * ridgeHi);
        r = r * (1 - 0.75 * baseMix) + 0.48 * (0.75 * baseMix);
        g = g * (1 - 0.75 * baseMix) + 0.72 * (0.75 * baseMix);
        b = b * (1 - 0.75 * baseMix) + 0.42 * (0.75 * baseMix);
        pushPoint(budBase, world, [r, g, b], birthStart + u * 0.14, birthStart, birthStart + 0.22);
      }
    }
  }

  function addStem(p0, p1, p2, radius, endBirth = 0.42) {
    const nT = 54;
    const nRing = 10;
    for (let it = 0; it < nT; it++) {
      const t = it / (nT - 1);
      const omt = 1 - t;
      const sx = omt * omt * p0[0] + 2 * omt * t * p1[0] + t * t * p2[0];
      const sy = omt * omt * p0[1] + 2 * omt * t * p1[1] + t * t * p2[1];
      const sz = omt * omt * p0[2] + 2 * omt * t * p1[2] + t * t * p2[2];
      const shade = 0.35 + 0.65 * Math.sin(t * Math.PI);
      const r = 0.28 * (1 - shade) + 0.56 * shade;
      const g = 0.56 * (1 - shade) + 0.84 * shade;
      const b = 0.25 * (1 - shade) + 0.44 * shade;
      const birth = t * endBirth;
      for (let ir = 0; ir < nRing; ir++) {
        const ang = (TAU * ir) / nRing;
        const jx = (rng() - 0.5) * radius * 0.36;
        const jy = (rng() - 0.5) * radius * 0.36;
        const jz = (rng() - 0.5) * radius * 0.36;
        const pt = [sx + Math.cos(ang) * radius + jx, sy + jy, sz + Math.sin(ang) * radius + jz];
        pushPoint(pt, pt, [r, g, b], birth, birth, birth + 0.05);
      }
    }
  }

  function addLeaf(base, direction, length, width, birthStart, arch = 0.18) {
    const basis = orientBasis(direction);
    const nU = 32;
    const nV = 13;
    for (let iu = 0; iu < nU; iu++) {
      const u0 = iu / (nU - 1);
      for (let iv = 0; iv < nV; iv++) {
        const v0 = -1 + (2 * iv) / (nV - 1);
        const u = Math.max(0, Math.min(1, u0 + (rng() - 0.5) * 0.02));
        const env = Math.sin(Math.PI * Math.pow(u, 0.65));
        const x = u * length;
        const y = v0 * width * env;
        const z = arch * length * Math.sin(Math.PI * u) - 0.12 * width * v0 * v0 * env;
        const world = toWorld([y, z, x], basis, base);
        const mid = Math.exp(-Math.pow(v0 / 0.25, 2)) * 0.65;
        const birth = birthStart + u * 0.18;
        pushPoint(
          base,
          world,
          [0.20 * (1 - mid) + 0.52 * mid, 0.48 * (1 - mid) + 0.80 * mid, 0.22 * (1 - mid) + 0.42 * mid],
          birth,
          birthStart,
          birthStart + 0.22
        );
      }
    }
  }

  function addBouquetRibbon(centerY = -0.92, radius = 0.115, birthStart = 0.76) {
    // 1. Satin wrap band around the stem bundle (visible 360 deg)
    const nU = 26;
    const nTheta = 64;
    for (let iu = 0; iu < nU; iu++) {
      const u = iu / (nU - 1); // -0.5..0.5 height
      const yOff = (u - 0.5) * 0.14;
      const pinch = 1.0 - 0.18 * Math.exp(-Math.pow((u - 0.5) * 3.5, 2));
      for (let it = 0; it < nTheta; it++) {
        const th = (TAU * it) / nTheta;
        const fold = 1.0 + 0.06 * Math.sin(th * 6 + u * 5);
        const rad = radius * pinch * fold;
        const x = Math.sin(th) * rad;
        const z = -0.06 + Math.cos(th) * rad;
        const y = centerY + yOff;
        const sheen = Math.pow(Math.max(0, 0.5 + 0.5 * Math.cos(th * 2 + u * 4)), 2);
        const rim = smoothstep(0.35, 0.5, Math.abs(u - 0.5));
        const hi = Math.min(1, 0.55 * sheen + 0.45 * rim);
        const r = 0.78 * (1 - hi) + 1.0 * hi;
        const g = 0.22 * (1 - hi) + 0.80 * hi;
        const b = 0.48 * (1 - hi) + 0.92 * hi;
        const birth = birthStart + (it / nTheta) * 0.10;
        pushPoint([x, y, z], [x, y, z], [r, g, b], birth, birth, birth + 0.06);
      }
    }

    // 2. Central bow knot at front of the wrap
    const knotZ = -0.06 + radius + 0.015;
    for (let i = 0; i < 160; i++) {
      const a = rng() * TAU;
      const b = (rng() - 0.5) * Math.PI;
      const kr = 0.036 * (0.4 + 0.6 * rng());
      const pt = [
        Math.cos(a) * Math.cos(b) * kr * 1.1,
        centerY + Math.sin(b) * kr * 0.85,
        knotZ + Math.sin(a) * Math.cos(b) * kr * 0.7,
      ];
      pushPoint([0, centerY, knotZ], pt, [1.0, 0.76, 0.90], birthStart + 0.10, birthStart + 0.10, birthStart + 0.18);
    }

    // 3. Left & Right 3D bow loops
    for (const side of [-1, 1]) {
      const nL = 34;
      const nW = 14;
      for (let il = 0; il < nL; il++) {
        const t = il / (nL - 1);
        const ang = t * TAU;
        const loopR = 0.13 * Math.sin(ang * 0.5);
        const lx = side * (0.02 + Math.sin(ang * 0.5) * 0.20 * (0.55 + 0.45 * Math.cos(ang * 0.5)));
        const ly = centerY + Math.sin(ang) * 0.065;
        const lz = knotZ + 0.02 + Math.sin(ang * 0.5) * 0.045;
        for (let iw = 0; iw < nW; iw++) {
          const w = (iw / (nW - 1) - 0.5) * 0.065 * (0.4 + 0.6 * loopR / 0.13);
          const pt = [lx, ly + w * 0.65, lz + w * 0.55];
          const edgeHi = smoothstep(0.3, 0.5, Math.abs(iw / (nW - 1) - 0.5));
          const r = 0.84 * (1 - edgeHi) + 1.0 * edgeHi;
          const g = 0.26 * (1 - edgeHi) + 0.84 * edgeHi;
          const b = 0.54 * (1 - edgeHi) + 0.94 * edgeHi;
          const birth = birthStart + 0.11 + t * 0.06;
          pushPoint([0, centerY, knotZ], pt, [r, g, b], birth, birthStart + 0.11, birthStart + 0.20);
        }
      }
    }

    // 4. Two flowing ribbon tails hanging down
    for (const side of [-1, 1]) {
      const nT = 36;
      const nW = 10;
      for (let it = 0; it < nT; it++) {
        const t = it / (nT - 1);
        const tx = side * (0.02 + t * 0.15 + 0.025 * Math.sin(t * 5.0));
        const ty = centerY - 0.02 - t * 0.36;
        const tz = knotZ + 0.015 + 0.03 * Math.sin(t * 4.0);
        for (let iw = 0; iw < nW; iw++) {
          const w = (iw / (nW - 1) - 0.5) * (0.042 + 0.018 * t);
          const pt = [tx + w, ty, tz + w * 0.2 * side];
          const edgeHi = smoothstep(0.28, 0.5, Math.abs(iw / (nW - 1) - 0.5));
          const fade = 1.0 - 0.2 * t;
          const r = (0.82 * (1 - edgeHi) + 1.0 * edgeHi) * fade;
          const g = (0.24 * (1 - edgeHi) + 0.80 * edgeHi) * fade;
          const b = (0.50 * (1 - edgeHi) + 0.92 * edgeHi) * fade;
          const birth = birthStart + 0.14 + t * 0.08;
          pushPoint([0, centerY, knotZ], pt, [r, g, b], birth, birthStart + 0.14, birthStart + 0.22);
        }
      }
    }
  }

  // Assemble bouquet: 11 open lilies + 4 closed buds arranged in a full 360° 3D dome
  // Front-facing lilies
  addLilyFlower(0.76, [0.10, 0.80, 0.08], [-0.10, 0.14, 0.98], 0.22, 0.04);   // Top center-right hero lily
  addLilyFlower(0.66, [-0.46, 0.22, 0.24], [-0.42, 0.16, 0.89], 0.68, 0.10);  // Front-left lily
  addLilyFlower(0.64, [0.50, 0.26, 0.22], [0.42, 0.16, 0.89], 0.45, 0.15);    // Front-right lily
  addLilyFlower(0.58, [-0.08, -0.30, 0.34], [-0.06, -0.16, 0.98], 0.95, 0.20); // Front-lower lily
  addLilyBud(0.70, [0.38, -0.44, 0.18], [0.24, 0.88, 0.40], 0.42);            // Front-right bud

  // Back-facing lilies & bud
  addLilyFlower(0.70, [-0.14, 0.68, -0.26], [-0.16, 0.18, -0.97], 0.52, 0.08); // Back upper-left lily
  addLilyFlower(0.65, [0.40, 0.14, -0.32], [0.42, 0.10, -0.90], 0.85, 0.14);   // Back mid-right lily
  addLilyFlower(0.60, [-0.36, -0.24, -0.30], [-0.36, -0.10, -0.93], 0.15, 0.19); // Back lower-left lily
  addLilyBud(0.68, [0.08, -0.36, -0.34], [0.08, 0.86, -0.50], 0.44);           // Back bud

  // Left-side lilies & bud (facing -X so left 90° profile is full & rounded)
  addLilyFlower(0.66, [-0.66, 0.44, -0.04], [-0.94, 0.24, 0.22], 0.35, 0.11);  // Left upper lily
  addLilyFlower(0.62, [-0.68, -0.12, -0.06], [-0.96, -0.06, -0.26], 0.78, 0.17); // Left lower lily
  addLilyBud(0.64, [-0.54, -0.42, 0.02], [-0.52, 0.82, 0.22], 0.43);           // Left bud

  // Right-side lilies & bud (facing +X so right 90° profile is full & rounded)
  addLilyFlower(0.66, [0.68, 0.42, -0.04], [0.94, 0.22, -0.22], 0.58, 0.12);   // Right upper lily
  addLilyFlower(0.62, [0.68, -0.10, 0.04], [0.96, -0.06, 0.26], 0.12, 0.18);   // Right lower lily
  addLilyBud(0.64, [0.56, -0.40, -0.08], [0.52, 0.82, -0.22], 0.45);           // Right bud

  // Stems growing from the root (0, -1.28, -0.04)
  addStem([0.00, -1.28, -0.04], [0.05, -0.25, 0.02], [0.10, 0.74, 0.08], 0.026, 0.42);
  addStem([-0.02, -1.28, -0.04], [-0.30, -0.52, 0.12], [-0.42, 0.16, 0.22], 0.023, 0.44);
  addStem([0.02, -1.28, -0.04], [0.32, -0.50, 0.12], [0.46, 0.20, 0.20], 0.023, 0.46);
  addStem([-0.01, -1.28, -0.04], [-0.05, -0.80, 0.18], [-0.08, -0.34, 0.32], 0.022, 0.48);
  addStem([0.03, -1.28, -0.04], [0.24, -0.84, 0.08], [0.38, -0.46, 0.18], 0.022, 0.40);
  // Back stems
  addStem([-0.01, -1.28, -0.04], [-0.08, -0.28, -0.18], [-0.14, 0.62, -0.24], 0.024, 0.43);
  addStem([0.01, -1.28, -0.04], [0.24, -0.56, -0.22], [0.38, 0.10, -0.30], 0.022, 0.45);
  addStem([-0.02, -1.28, -0.04], [-0.22, -0.78, -0.20], [-0.34, -0.26, -0.28], 0.022, 0.47);
  addStem([0.00, -1.28, -0.04], [0.04, -0.84, -0.24], [0.08, -0.38, -0.32], 0.021, 0.41);
  // Left & Right side stems
  addStem([-0.02, -1.28, -0.04], [-0.42, -0.48, -0.02], [-0.62, 0.38, -0.04], 0.023, 0.44);
  addStem([-0.02, -1.28, -0.04], [-0.44, -0.76, -0.04], [-0.64, -0.14, -0.06], 0.022, 0.46);
  addStem([-0.01, -1.28, -0.04], [-0.34, -0.86, 0.00], [-0.52, -0.44, 0.02], 0.021, 0.42);
  addStem([0.02, -1.28, -0.04], [0.44, -0.48, -0.02], [0.64, 0.36, -0.04], 0.023, 0.45);
  addStem([0.02, -1.28, -0.04], [0.44, -0.76, 0.02], [0.64, -0.12, 0.04], 0.022, 0.47);
  addStem([0.02, -1.28, -0.04], [0.36, -0.86, -0.06], [0.54, -0.42, -0.08], 0.021, 0.42);

  // Leaves unfurling along the stems (front, back, left, right)
  addLeaf([0.01, -1.10, -0.02], [0.74, 0.42, 0.24], 0.88, 0.12, 0.12);
  addLeaf([-0.01, -1.00, -0.02], [-0.76, 0.36, 0.24], 0.84, 0.12, 0.14);
  addLeaf([0.08, 0.16, 0.04], [0.78, 0.38, 0.18], 0.66, 0.10, 0.28);
  addLeaf([0.10, 0.22, 0.02], [-0.68, 0.45, 0.16], 0.62, 0.10, 0.30);
  addLeaf([0.28, -0.78, 0.06], [0.72, 0.62, 0.22], 0.70, 0.10, 0.22);
  addLeaf([-0.22, -0.68, 0.08], [-0.74, -0.10, 0.30], 0.70, 0.10, 0.24);
  addLeaf([0.02, -0.96, -0.14], [0.35, 0.48, -0.78], 0.80, 0.11, 0.16);
  addLeaf([-0.04, -0.82, -0.16], [-0.42, 0.42, -0.76], 0.76, 0.11, 0.18);
  addLeaf([0.14, -0.18, -0.20], [0.58, 0.32, -0.70], 0.64, 0.10, 0.28);
  addLeaf([-0.38, -0.56, -0.02], [-0.92, 0.26, 0.18], 0.66, 0.10, 0.26);
  addLeaf([0.38, -0.56, -0.02], [0.92, 0.26, -0.18], 0.66, 0.10, 0.26);

  // Satin ribbon wrap + bow tied around the stems after the flowers bloom
  addBouquetRibbon(-0.92, 0.115, 0.76);

  const numPts = rawClosed.length / 3;
  const ptsClosed = new Float32Array(rawClosed);
  const ptsOpen = new Float32Array(rawOpen);
  const cols = new Uint8Array(rawCols);
  const births = new Float32Array(rawBirth);
  const bloomStarts = new Float32Array(rawBloomStart);
  const bloomEnds = new Float32Array(rawBloomEnd);

  const projX = new Int16Array(numPts);
  const projY = new Int16Array(numPts);
  const projZ = new Float32Array(numPts);
  const order = new Int32Array(numPts);
  for (let i = 0; i < numPts; i++) order[i] = i;

  const sparkles = [];
  for (let i = 0; i < 30; i++) {
    sparkles.push({
      x: 0.06 + rng() * 0.88,
      y: 0.06 + rng() * 0.88,
      phase: rng() * TAU,
      speed: 1.4 + rng() * 1.8,
      size: 4 + rng() * 5,
      vx: (rng() - 0.5) * 0.006,
      vy: -0.004 - rng() * 0.006,
      life: -1,
    });
  }

  function spawnBurstSparkles(nx, ny, count) {
    for (let i = 0; i < count; i++) {
      const ang = rng() * TAU;
      const spd = 0.08 + rng() * 0.22;
      sparkles.push({
        x: nx,
        y: ny,
        phase: rng() * TAU,
        speed: 5 + rng() * 4,
        size: 5 + rng() * 7,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 1.0,
      });
    }
  }

  const BUF_W = 440;
  const BUF_H = 540;
  const bufCanvas = document.createElement("canvas");
  bufCanvas.width = BUF_W;
  bufCanvas.height = BUF_H;
  const bufCtx = bufCanvas.getContext("2d", { alpha: false });
  const bufImg = bufCtx.createImageData(BUF_W, BUF_H);
  const bufData = bufImg.data;

  const SM_W = 146;
  const SM_H = 180;
  const smokeCanvas = document.createElement("canvas");
  smokeCanvas.width = SM_W;
  smokeCanvas.height = SM_H;
  const smokeCtx = smokeCanvas.getContext("2d", { alpha: false });
  const smokeImg = smokeCtx.createImageData(SM_W, SM_H);
  const smokeData = smokeImg.data;

  function updatePointer(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    state.pointerX = Math.max(-1, Math.min(1, nx * 2 - 1));
    state.pointerY = Math.max(-1, Math.min(1, ny * 2 - 1));
    state.pointerActive = true;
  }

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    state.isDragging = true;
    state.dragMoved = false;
    state.downX = e.clientX;
    state.downY = e.clientY;
    state.lastDragX = e.clientX;
    state.lastDragY = e.clientY;
    state.velYaw = 0;
    state.velPitch = 0;
    updatePointer(e.clientX, e.clientY);
  });

  window.addEventListener("pointermove", (e) => {
    updatePointer(e.clientX, e.clientY);
    if (!state.isDragging) return;
    const dx = e.clientX - state.lastDragX;
    const dy = e.clientY - state.lastDragY;
    state.lastDragX = e.clientX;
    state.lastDragY = e.clientY;
    if (Math.hypot(e.clientX - state.downX, e.clientY - state.downY) > 6) {
      state.dragMoved = true;
    }
    const dYaw = dx * 0.01;
    const dPitch = dy * 0.008;
    state.dragYaw += dYaw;
    state.dragPitch = Math.max(-1.35, Math.min(1.35, state.dragPitch + dPitch));
    state.velYaw = dYaw * 40;
    state.velPitch = dPitch * 40;
  });

  function endDrag(e) {
    if (!state.isDragging) return;
    state.isDragging = false;
    if (!state.dragMoved && e && e.type === "pointerup") {
      const rect = canvas.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      triggerPulse(nx, ny);
    }
  }

  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
  window.addEventListener("pointerleave", () => {
    state.pointerActive = false;
  });

  let viewW = 0;
  let viewH = 0;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = Math.floor(window.innerWidth * dpr);
    viewH = Math.floor(window.innerHeight * dpr);
    canvas.width = viewW;
    canvas.height = viewH;
  }
  window.addEventListener("resize", resize);
  resize();

  function renderSmoke(seconds, introProgress) {
    const t = seconds * 0.75;
    const mx = state.smoothX * 0.35;
    const my = state.smoothY * 0.35;
    const pulseBoost = (1 + state.pulseEnergy * 0.85) * smoothstep(0.05, 0.75, introProgress);
    let idx = 0;

    for (let j = 0; j < SM_H; j++) {
      const y = (j / (SM_H - 1)) * 2 - 1;
      for (let i = 0; i < SM_W; i++) {
        const x = (i / (SM_W - 1)) * 2 - 1;
        const dx = x - mx;
        const dy = y - my;
        const cursorGlow = Math.exp(-(dx * dx + dy * dy) * 3.2) * (state.pointerActive ? 0.32 : 0.08);

        const warpX = x + 0.18 * Math.sin(y * 3.1 + t * 0.9 + mx) + 0.08 * Math.cos(y * 6.2 - t * 1.3);
        const wave = 0.5 + 0.5 * Math.sin(warpX * 4.4 - y * 2.6 - t * 1.4);
        const b = warpX * 7.5 + y * 4.0 - t * 2.1;

        const radial = Math.exp(-((x * 0.75) ** 2 + ((y + 0.02) * 0.65) ** 2) * 0.68);
        const veil = smoothstep(0.38, 0.92, wave);
        const edge = Math.exp(-(((wave - 0.55) / 0.10) ** 2));
        const wisp = (0.25 + 0.75 * veil) * Math.pow(Math.max(0, 0.5 + 0.5 * Math.cos(b)), 2.6);

        const strength = (radial * (0.36 * veil + 0.52 * edge + 0.55 * wisp + 0.08) + cursorGlow) * pulseBoost;
        const cw = Math.min(0.7 * wisp, 0.5);

        smokeData[idx++] = Math.min(255, ((0.48 + 0.85 * cw) * strength) * 255);
        smokeData[idx++] = Math.min(255, ((0.18 + 0.52 * cw) * strength) * 255);
        smokeData[idx++] = Math.min(255, ((0.36 + 0.72 * cw) * strength) * 255);
        smokeData[idx++] = 255;
      }
    }
    smokeCtx.putImageData(smokeImg, 0, 0);
  }

  let lastTime = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    const seconds = now / 1000;
    const introProgress = Math.min(1.0, (now - state.introStart) / (state.introDuration * 1000));
    if (dedicationEl) {
      dedicationEl.classList.toggle("visible", introProgress >= 0.92);
    }

    const targetX = state.pointerActive ? state.pointerX : 0;
    const targetY = state.pointerActive ? state.pointerY : 0;
    state.smoothX += (targetX - state.smoothX) * Math.min(1, dt * 6.5);
    state.smoothY += (targetY - state.smoothY) * Math.min(1, dt * 6.5);
    state.pulseEnergy = Math.max(0, state.pulseEnergy - dt * 1.4);

    if (!state.isDragging) {
      state.dragYaw += state.velYaw * dt;
      state.dragPitch = Math.max(-1.35, Math.min(1.35, state.dragPitch + state.velPitch * dt));
      const velDamping = Math.pow(0.03, dt);
      state.velYaw *= velDamping;
      state.velPitch *= velDamping;

      // Smoothly spring X-axis tilt (pitch) back to normal upright position
      state.dragPitch *= Math.pow(0.12, dt);

      if (state.autoSpin) {
        state.dragYaw += dt * 0.65;
      } else {
        // Wrap to [-PI, PI] so it returns to front via the shortest path
        state.dragYaw = (((state.dragYaw + Math.PI) % TAU) + TAU) % TAU - Math.PI;
        state.dragYaw *= Math.pow(0.18, dt);
      }
    }

    renderSmoke(seconds, introProgress);
    bufCtx.imageSmoothingEnabled = true;
    bufCtx.drawImage(smokeCanvas, 0, 0, BUF_W, BUF_H);
    const bg = bufCtx.getImageData(0, 0, BUF_W, BUF_H);
    bufData.set(bg.data);

    const phase = TAU * (seconds / 8.0);
    const autoYaw = state.autoSway ? (10 * Math.PI / 180) * Math.sin(phase) : 0;
    const autoRoll = state.autoSway ? (4.5 * Math.PI / 180) * Math.sin(phase + 0.9) : 0;
    const autoPitch = state.autoSway ? (3.0 * Math.PI / 180) * Math.cos(phase * 0.5) : 0;

    const yaw = autoYaw + state.dragYaw + state.smoothX * 0.24;
    const pitch = autoPitch + state.dragPitch - state.smoothY * 0.16;
    const roll = autoRoll - state.smoothX * 0.08;

    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);

    const m00 = cr * cy;
    const m01 = cr * sy * sp - sr * cp;
    const m02 = cr * sy * cp + sr * sp;
    const m10 = sr * cy;
    const m11 = sr * sy * sp + cr * cp;
    const m12 = sr * sy * cp - cr * sp;
    const m20 = -sy;
    const m21 = cy * sp;
    const m22 = cy * cp;

    const camZ = 3.25;
    const scale = Math.min(BUF_W, BUF_H) * 0.94;
    const halfW = BUF_W * 0.5;
    const halfH = BUF_H * 0.52;

    for (let i = 0; i < numPts; i++) {
      if (introProgress < births[i]) {
        projX[i] = -1;
        projY[i] = -1;
        projZ[i] = 999;
        continue;
      }

      const bloomT = introProgress >= 1.0 ? 1.0 : smoothstep(bloomStarts[i], bloomEnds[i], introProgress);
      const p3 = i * 3;
      const x = ptsClosed[p3] + (ptsOpen[p3] - ptsClosed[p3]) * bloomT;
      const y = ptsClosed[p3 + 1] + (ptsOpen[p3 + 1] - ptsClosed[p3 + 1]) * bloomT;
      const z = ptsClosed[p3 + 2] + (ptsOpen[p3 + 2] - ptsClosed[p3 + 2]) * bloomT;

      const rx = m00 * x + m01 * y + m02 * z;
      const ry = m10 * x + m11 * y + m12 * z;
      const rz = m20 * x + m21 * y + m22 * z;

      const depth = camZ - rz;
      projZ[i] = depth;
      if (depth > 0.3) {
        projX[i] = Math.round(halfW + (rx / depth) * scale);
        projY[i] = Math.round(halfH - (ry / depth) * scale);
      } else {
        projX[i] = -1;
        projY[i] = -1;
      }
    }

    order.sort((a, b) => projZ[b] - projZ[a]);

    const pulseBright = 1 + state.pulseEnergy * 0.45;
    for (let k = 0; k < numPts; k++) {
      const i = order[k];
      const px = projX[i];
      const py = projY[i];
      if (px < 0 || px >= BUF_W || py < 0 || py >= BUF_H) continue;

      const c3 = i * 3;
      const r = Math.min(255, cols[c3] * pulseBright);
      const g = Math.min(255, cols[c3 + 1] * pulseBright);
      const b = Math.min(255, cols[c3 + 2] * pulseBright);

      const pIdx = (py * BUF_W + px) * 4;
      bufData[pIdx] = r;
      bufData[pIdx + 1] = g;
      bufData[pIdx + 2] = b;

      if (px + 1 < BUF_W) {
        const pIdxR = pIdx + 4;
        bufData[pIdxR] = Math.max(bufData[pIdxR], r * 0.85);
        bufData[pIdxR + 1] = Math.max(bufData[pIdxR + 1], g * 0.85);
        bufData[pIdxR + 2] = Math.max(bufData[pIdxR + 2], b * 0.85);
      }
    }

    if (state.scanlines) {
      for (let y = 0; y < BUF_H; y++) {
        const mod = 0.52 + 0.48 * Math.cos(y * (TAU / 3));
        const rowStart = y * BUF_W * 4;
        for (let x = 0; x < BUF_W; x++) {
          const idx = rowStart + x * 4;
          bufData[idx] *= mod;
          bufData[idx + 1] *= mod;
          bufData[idx + 2] *= mod;
        }
      }
    }

    bufCtx.putImageData(bufImg, 0, 0);

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, viewW, viewH);

    const aspectBuf = BUF_W / BUF_H;
    const aspectView = viewW / viewH;
    let drawW, drawH;
    if (aspectView > aspectBuf) {
      drawH = viewH;
      drawW = drawH * aspectBuf;
    } else {
      drawW = viewW;
      drawH = drawW / aspectBuf;
    }
    const drawX = (viewW - drawW) * 0.5;
    const drawY = (viewH - drawH) * 0.5;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bufCanvas, drawX, drawY, drawW, drawH);

    ctx.globalCompositeOperation = "lighter";
    const bloomPx = Math.round(10 + state.pulseEnergy * 8);
    ctx.filter = `blur(${bloomPx}px)`;
    ctx.globalAlpha = 0.72 + state.pulseEnergy * 0.28;
    ctx.drawImage(bufCanvas, drawX, drawY, drawW, drawH);
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = sparkles.length - 1; i >= 0; i--) {
      const s = sparkles[i];
      if (s.life >= 0) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= 0.96;
        s.vy *= 0.96;
        s.life -= dt * 0.95;
        if (s.life <= 0) {
          sparkles.splice(i, 1);
          continue;
        }
      } else {
        s.x = (s.x + s.vx * dt + 1) % 1;
        s.y = (s.y + s.vy * dt + 1) % 1;
      }

      const twinkle = 0.5 + 0.5 * Math.sin(seconds * s.speed + s.phase);
      const alpha = (s.life >= 0 ? s.life : twinkle) * 0.95 * smoothstep(0.1, 0.7, introProgress);
      if (alpha < 0.2) continue;

      const sx = s.x * viewW;
      const sy = s.y * viewH;
      const rad = s.size * (viewH / 560) * (0.7 + 0.4 * twinkle);

      ctx.strokeStyle = `rgba(255, 225, 242, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(1, viewH / 520);
      ctx.beginPath();
      ctx.moveTo(sx - rad, sy);
      ctx.lineTo(sx + rad, sy);
      ctx.moveTo(sx, sy - rad);
      ctx.lineTo(sx, sy + rad);
      ctx.stroke();
    }
    ctx.restore();

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
