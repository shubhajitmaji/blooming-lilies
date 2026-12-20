(() => {
  const TAU = Math.PI * 2;

  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d");

  const replayBtn = document.getElementById("replay-btn");
  const toggleSpinBtn = document.getElementById("toggle-spin");
  const toggleSwayBtn = document.getElementById("toggle-sway");
  const pulseBtn = document.getElementById("pulse-btn");

  const state = {
    autoSway: true,
    autoSpin: false,
    introDuration: 4.2,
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
  });

  toggleSpinBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.autoSpin = !state.autoSpin;
    toggleSpinBtn.classList.toggle("active", state.autoSpin);
  });

  toggleSwayBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.autoSway = !state.autoSway;
    toggleSwayBtn.classList.toggle("active", state.autoSway);
  });

  function triggerPulse(normX = 0.5, normY = 0.5) {
    state.pulseEnergy = 1.0;
    spawnFallingPetals(normX, normY, 10);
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
    triggerPulse(0.5, 0.45);
  });

  if (window.location.protocol.startsWith("http")) {
    fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg) return;
        if (typeof cfg.intro_duration === "number") state.introDuration = cfg.intro_duration;
        if (typeof cfg.auto_sway === "boolean") {
          state.autoSway = cfg.auto_sway;
          toggleSwayBtn.classList.toggle("active", state.autoSway);
        }
      })
      .catch(() => {});
  }

  function createRng(seed = 108) {
    let s = seed >>> 0;
    return () => {
      s = (1664525 * s + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  const rng = createRng(108);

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

  // Fibrous 3D wireframe strand storage: each segment has closed/open endpoints, color, birth, bloom window
  const segA_closed = [];
  const segB_closed = [];
  const segA_open = [];
  const segB_open = [];
  const segColors = [];
  const segBirth = [];
  const segBloomStart = [];
  const segBloomEnd = [];
  const segWidth = [];

  function pushSeg(aClosed, bClosed, aOpen, bOpen, rgbStr, birth, bStart, bEnd, width = 1.0) {
    segA_closed.push(aClosed[0], aClosed[1], aClosed[2]);
    segB_closed.push(bClosed[0], bClosed[1], bClosed[2]);
    segA_open.push(aOpen[0], aOpen[1], aOpen[2]);
    segB_open.push(bOpen[0], bOpen[1], bOpen[2]);
    segColors.push(rgbStr);
    segBirth.push(birth);
    segBloomStart.push(bStart);
    segBloomEnd.push(bEnd);
    segWidth.push(width);
  }

  function colorStr(r, g, b, a = 0.72) {
    return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a.toFixed(2)})`;
  }

  // 1. Ruffled Fibrous Rose / Peony (layered golden-angle petal whorls with glowing wireframe strands)
  function addFibrousRose(scale, center, forward, baseCol, tipCol, bloomDelay) {
    const basis = orientBasis(forward);
    const bStart = 0.42 + bloomDelay;
    const bEnd = Math.min(0.96, bStart + 0.38);
    const numPetals = 26;
    const golden = 2.3999632;

    for (let p = 0; p < numPetals; p++) {
      const frac = p / (numPetals - 1); // 0 = inner, 1 = outer
      const phi = p * golden + rng() * 0.15;
      const tiltOpen = 0.18 + frac * 1.08;
      const tiltClosed = 0.06 + frac * 0.24;
      const rad = (0.04 + frac * 0.22) * scale;
      const pHeight = (0.28 + 0.26 * frac) * scale;
      const pWidth = (0.12 + 0.20 * frac) * scale;

      const cp = Math.cos(phi);
      const sp = Math.sin(phi);

      const nArc = 9;
      const nRibs = 5;
      const gridOpen = [];
      const gridClosed = [];

      for (let ir = 0; ir < nRibs; ir++) {
        const u = ir / (nRibs - 1);
        const rowO = [];
        const rowC = [];
        for (let ia = 0; ia < nArc; ia++) {
          const v = (ia / (nArc - 1)) * 2 - 1;
          const ruffle = 0.04 * scale * Math.sin(v * Math.PI * 2.5 + p) * u;
          const cup = Math.sin(u * Math.PI * 0.85);

          // Open petal local
          const rO = rad + u * pHeight * Math.sin(tiltOpen) + ruffle;
          const zO = u * pHeight * Math.cos(tiltOpen) - 0.06 * scale * u * u;
          const latO = v * pWidth * cup;
          const lxO = rO * cp - latO * sp;
          const lyO = rO * sp + latO * cp;
          rowO.push(toWorld([lxO, lyO, zO], basis, center));

          // Closed bud local
          const rC = rad * 0.4 + u * pHeight * Math.sin(tiltClosed);
          const zC = u * pHeight * Math.cos(tiltClosed) * 1.1;
          const latC = v * pWidth * cup * 0.35;
          const lxC = rC * cp - latC * sp;
          const lyC = rC * sp + latC * cp;
          rowC.push(toWorld([lxC, lyC, zC], basis, center));
        }
        gridOpen.push(rowO);
        gridClosed.push(rowC);
      }

      const mix = 0.2 + 0.8 * frac;
      const cr = baseCol[0] * (1 - mix) + tipCol[0] * mix;
      const cg = baseCol[1] * (1 - mix) + tipCol[1] * mix;
      const cb = baseCol[2] * (1 - mix) + tipCol[2] * mix;
      const col = colorStr(cr, cg, cb, 0.58 + 0.28 * frac);
      const edgeCol = colorStr(Math.min(1, cr + 0.25), Math.min(1, cg + 0.25), Math.min(1, cb + 0.25), 0.78);
      const birth = bStart - 0.06 + frac * 0.08;

      // Radial ribs + ruffled edge arcs
      for (let ir = 0; ir < nRibs; ir++) {
        for (let ia = 0; ia < nArc; ia++) {
          if (ir < nRibs - 1) {
            pushSeg(
              gridClosed[ir][ia],
              gridClosed[ir + 1][ia],
              gridOpen[ir][ia],
              gridOpen[ir + 1][ia],
              col,
              birth,
              bStart,
              bEnd,
              0.85
            );
          }
          if (ia < nArc - 1 && ir >= nRibs - 2) {
            pushSeg(
              gridClosed[ir][ia],
              gridClosed[ir][ia + 1],
              gridOpen[ir][ia],
              gridOpen[ir][ia + 1],
              edgeCol,
              birth,
              bStart,
              bEnd,
              1.05
            );
          }
        }
      }
    }
  }

  // 2. Wireframe Trumpet Lily (white / lavender accent flowers)
  function addWireframeTrumpet(scale, center, forward, innerCol, outerCol, bloomDelay) {
    const basis = orientBasis(forward);
    const bStart = 0.44 + bloomDelay;
    const bEnd = Math.min(0.96, bStart + 0.34);

    for (let idx = 0; idx < 6; idx++) {
      const phi = idx * (TAU / 6) + 0.3;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const nU = 6;
      const nV = 5;
      const gridO = [];
      const gridC = [];

      for (let iu = 0; iu < nU; iu++) {
        const u = iu / (nU - 1);
        const rowO = [];
        const rowC = [];
        const env = Math.sin(Math.PI * Math.pow(u, 0.72));
        for (let iv = 0; iv < nV; iv++) {
          const v = (iv / (nV - 1)) * 2 - 1;
          const px = u * 0.56 * scale;
          const py = v * 0.16 * scale * env;
          const pz = 0.34 * scale * u - 0.18 * scale * Math.pow(Math.max(0, u - 0.5), 2);
          rowO.push(toWorld([px * cp - py * sp, px * sp + py * cp, pz], basis, center));

          const cx = u * 0.16 * scale;
          const cy = v * 0.06 * scale * env;
          const cz = 0.56 * scale * u;
          rowC.push(toWorld([cx * cp - cy * sp, cx * sp + cy * cp, cz], basis, center));
        }
        gridO.push(rowO);
        gridC.push(rowC);
      }

      const col = colorStr(outerCol[0], outerCol[1], outerCol[2], 0.72);
      const hiCol = colorStr(innerCol[0], innerCol[1], innerCol[2], 0.85);
      for (let iu = 0; iu < nU; iu++) {
        for (let iv = 0; iv < nV; iv++) {
          if (iu < nU - 1) {
            pushSeg(gridC[iu][iv], gridC[iu + 1][iv], gridO[iu][iv], gridO[iu + 1][iv], iu < 2 ? hiCol : col, bStart - 0.05, bStart, bEnd, 0.9);
          }
          if (iv < nV - 1) {
            pushSeg(gridC[iu][iv], gridC[iu][iv + 1], gridO[iu][iv], gridO[iu][iv + 1], col, bStart - 0.05, bStart, bEnd, 0.8);
          }
        }
      }
    }
  }

  // 3. Closed Wireframe Bud
  function addWireframeBud(scale, center, forward, colRgb, birthStart) {
    const basis = orientBasis(forward);
    const nU = 8;
    const nTh = 12;
    const grid = [];
    for (let iu = 0; iu < nU; iu++) {
      const u = iu / (nU - 1);
      const r = 0.16 * scale * Math.sin(Math.PI * Math.pow(u, 0.78));
      const row = [];
      for (let it = 0; it < nTh; it++) {
        const th = (TAU * it) / nTh;
        row.push(toWorld([r * Math.cos(th), r * Math.sin(th), 0.56 * scale * u], basis, center));
      }
      grid.push(row);
    }
    const cStr = colorStr(colRgb[0], colRgb[1], colRgb[2], 0.76);
    for (let iu = 0; iu < nU; iu++) {
      for (let it = 0; it < nTh; it++) {
        const nextIt = (it + 1) % nTh;
        if (iu < nU - 1) {
          pushSeg(center, center, grid[iu][it], grid[iu + 1][it], cStr, birthStart + iu * 0.01, birthStart, birthStart + 0.22, 0.9);
        }
        pushSeg(center, center, grid[iu][it], grid[iu][nextIt], cStr, birthStart + iu * 0.01, birthStart, birthStart + 0.22, 0.8);
      }
    }
  }

  // 4. Emerald Stems & Curling Tendrils
  function addStem(p0, p1, p2, endBirth = 0.42) {
    const nT = 22;
    const pts = [];
    for (let i = 0; i < nT; i++) {
      const t = i / (nT - 1);
      const omt = 1 - t;
      pts.push([
        omt * omt * p0[0] + 2 * omt * t * p1[0] + t * t * p2[0],
        omt * omt * p0[1] + 2 * omt * t * p1[1] + t * t * p2[1],
        omt * omt * p0[2] + 2 * omt * t * p1[2] + t * t * p2[2],
      ]);
    }
    for (let i = 0; i < nT - 1; i++) {
      const birth = (i / (nT - 1)) * endBirth;
      const col = colorStr(0.22, 0.76, 0.48, 0.78);
      pushSeg(pts[i], pts[i + 1], pts[i], pts[i + 1], col, birth, birth, birth + 0.04, 1.5);
    }
  }

  function addTendril(base, dir, scale = 0.35, birthStart = 0.35) {
    const basis = orientBasis(dir);
    const nT = 18;
    const pts = [];
    for (let i = 0; i < nT; i++) {
      const t = i / (nT - 1);
      const ang = t * TAU * 1.4;
      const rad = 0.06 * scale * Math.sin(t * Math.PI);
      pts.push(toWorld([rad * Math.cos(ang), rad * Math.sin(ang), t * scale], basis, base));
    }
    const col = colorStr(0.32, 0.85, 0.56, 0.65);
    for (let i = 0; i < nT - 1; i++) {
      const b = birthStart + (i / nT) * 0.14;
      pushSeg(base, base, pts[i], pts[i + 1], col, b, b, b + 0.06, 0.9);
    }
  }

  // 5. Golden-green satin wrap ribbon tied around stems after bloom
  function addGoldRibbonWrap(centerY = -0.78, radius = 0.13, birthStart = 0.76) {
    const nTurns = 4;
    const nSteps = 90;
    const pts = [];
    for (let i = 0; i <= nSteps; i++) {
      const t = i / nSteps;
      const ang = t * TAU * nTurns;
      const y = centerY - 0.08 + t * 0.16;
      const r = radius * (1 + 0.05 * Math.sin(ang * 2));
      pts.push([Math.sin(ang) * r, y, -0.02 + Math.cos(ang) * r]);
    }
    for (let i = 0; i < nSteps; i++) {
      const t = i / nSteps;
      const col = colorStr(0.88, 0.76, 0.34, 0.84);
      const b = birthStart + t * 0.16;
      pushSeg(pts[i], pts[i], pts[i], pts[i + 1], col, b, b, b + 0.05, 1.45);
    }
    // Two ribbon tails
    for (const side of [-1, 1]) {
      const nTail = 14;
      const tPts = [];
      for (let i = 0; i < nTail; i++) {
        const t = i / (nTail - 1);
        tPts.push([side * (0.04 + t * 0.18), centerY - 0.02 - t * 0.32, radius + 0.02 + 0.03 * Math.sin(t * 4)]);
      }
      const col = colorStr(0.95, 0.82, 0.42, 0.76);
      for (let i = 0; i < nTail - 1; i++) {
        const b = birthStart + 0.12 + (i / nTail) * 0.08;
        pushSeg(tPts[0], tPts[0], tPts[i], tPts[i + 1], col, b, b, b + 0.06, 1.3);
      }
    }
  }

  // Assemble Mixed 360° Bouquet (matches rose_thumb.jpg palette & lushness)
  // Large Fibrous Roses (Front, Back, Left, Right)
  addFibrousRose(1.18, [0.02, 0.64, 0.04], [-0.04, 0.35, 0.94], [0.78, 0.20, 0.14], [1.0, 0.54, 0.36], 0.04); // Top coral-red hero rose
  addFibrousRose(1.12, [-0.14, 0.08, 0.26], [-0.16, 0.04, 0.98], [0.85, 0.42, 0.52], [1.0, 0.84, 0.90], 0.10); // Center blush-pink rose
  addFibrousRose(0.96, [-0.62, -0.08, 0.08], [-0.72, 0.12, 0.68], [0.82, 0.28, 0.20], [1.0, 0.62, 0.48], 0.14); // Left salmon-coral rose
  addFibrousRose(0.90, [-0.52, -0.46, 0.14], [-0.58, -0.22, 0.78], [0.70, 0.30, 0.38], [0.95, 0.64, 0.70], 0.18); // Lower-left dusty rose

  // Back & Right roses for 360° fullness
  addFibrousRose(1.06, [0.06, 0.48, -0.32], [0.08, 0.28, -0.96], [0.82, 0.24, 0.24], [1.0, 0.60, 0.50], 0.08); // Back upper rose
  addFibrousRose(0.96, [0.56, 0.08, -0.14], [0.76, 0.12, -0.64], [0.88, 0.44, 0.54], [1.0, 0.82, 0.88], 0.15); // Right-back pink rose
  addFibrousRose(0.92, [-0.36, -0.18, -0.34], [-0.42, -0.08, -0.90], [0.76, 0.26, 0.32], [1.0, 0.68, 0.64], 0.19); // Back-left rose

  // Glowing White & Lavender Trumpet Lilies + Buds
  addWireframeTrumpet(0.88, [-0.56, 0.48, 0.02], [-0.55, 0.55, 0.62], [1.0, 1.0, 1.0], [1.0, 0.86, 0.92], 0.06); // Upper-left white trumpet
  addWireframeTrumpet(0.86, [0.58, 0.46, 0.04], [0.58, 0.50, 0.64], [1.0, 0.92, 0.96], [1.0, 0.68, 0.82], 0.12); // Upper-right pink-white trumpet
  addWireframeTrumpet(0.92, [0.34, 0.08, 0.26], [0.36, 0.08, 0.92], [1.0, 0.98, 1.0], [1.0, 0.82, 0.90], 0.15); // Center-right white glow
  addWireframeTrumpet(0.86, [0.44, -0.34, 0.22], [0.56, -0.12, 0.82], [0.84, 0.76, 1.0], [0.64, 0.50, 0.98], 0.20); // Lower-right lavender lily
  addWireframeBud(0.76, [0.74, -0.06, 0.02], [0.68, 0.66, 0.32], [0.72, 0.58, 1.0], 0.42); // Right lavender bud
  addWireframeBud(0.74, [-0.12, -0.38, -0.32], [-0.10, 0.82, -0.56], [0.96, 0.62, 0.78], 0.44); // Back bud

  // Stems from root (0, -1.18, -0.02)
  const root = [0.0, -1.18, -0.02];
  const stemTargets = [
    [0.02, 0.54, 0.02],
    [-0.14, 0.04, 0.22],
    [-0.56, -0.10, 0.06],
    [-0.48, -0.44, 0.12],
    [0.06, 0.42, -0.28],
    [0.50, 0.04, -0.12],
    [-0.34, -0.20, -0.30],
    [-0.50, 0.40, 0.00],
    [0.52, 0.38, 0.02],
    [0.32, 0.04, 0.22],
    [0.40, -0.36, 0.18],
    [0.68, -0.08, 0.02],
  ];
  for (const tgt of stemTargets) {
    const mid = [tgt[0] * 0.45, -0.55, tgt[2] * 0.45];
    addStem(root, mid, tgt, 0.42);
  }

  // Decorative curling tendrils
  addTendril([0.52, -0.44, 0.08], [0.85, 0.22, 0.45], 0.42, 0.36);
  addTendril([-0.46, -0.48, 0.06], [-0.85, 0.18, 0.48], 0.40, 0.38);
  addTendril([0.12, -0.52, -0.24], [0.22, 0.28, -0.92], 0.38, 0.38);

  // Golden ribbon wrap after bloom
  addGoldRibbonWrap(-0.78, 0.13, 0.76);

  const numSegs = segBirth.length;
  const arrA_c = new Float32Array(segA_closed);
  const arrB_c = new Float32Array(segB_closed);
  const arrA_o = new Float32Array(segA_open);
  const arrB_o = new Float32Array(segB_open);
  const arrBirth = new Float32Array(segBirth);
  const arrBStart = new Float32Array(segBloomStart);
  const arrBEnd = new Float32Array(segBloomEnd);

  const projAx = new Float32Array(numSegs);
  const projAy = new Float32Array(numSegs);
  const projBx = new Float32Array(numSegs);
  const projBy = new Float32Array(numSegs);
  const projZ = new Float32Array(numSegs);
  const order = new Int32Array(numSegs);
  for (let i = 0; i < numSegs; i++) order[i] = i;

  // Floating bokeh circles
  const bokehs = [];
  for (let i = 0; i < 16; i++) {
    bokehs.push({
      x: rng(),
      y: rng(),
      r: 12 + rng() * 34,
      vx: (rng() - 0.5) * 0.012,
      vy: -0.008 - rng() * 0.012,
      alpha: 0.04 + rng() * 0.08,
      phase: rng() * TAU,
    });
  }

  // Falling drifting rose petals
  const petals = [];
  for (let i = 0; i < 18; i++) {
    petals.push({
      x: rng(),
      y: rng(),
      vx: (rng() - 0.5) * 0.03,
      vy: 0.04 + rng() * 0.05,
      size: 4 + rng() * 6,
      rot: rng() * TAU,
      vRot: (rng() - 0.5) * 2.5,
      life: -1,
    });
  }

  function spawnFallingPetals(nx, ny, count) {
    for (let i = 0; i < count; i++) {
      const ang = rng() * TAU;
      const spd = 0.08 + rng() * 0.18;
      petals.push({
        x: nx,
        y: ny,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + 0.04,
        size: 5 + rng() * 6,
        rot: rng() * TAU,
        vRot: (rng() - 0.5) * 5.0,
        life: 1.0,
      });
    }
  }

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

  let lastTime = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    const seconds = now / 1000;
    const introProgress = Math.min(1.0, (now - state.introStart) / (state.introDuration * 1000));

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
      state.dragPitch *= Math.pow(0.12, dt);

      if (state.autoSpin) {
        state.dragYaw += dt * 0.65;
      } else {
        state.dragYaw = (((state.dragYaw + Math.PI) % TAU) + TAU) % TAU - Math.PI;
        state.dragYaw *= Math.pow(0.18, dt);
      }
    }

    // Dark crimson romance background
    const bgGrad = ctx.createRadialGradient(
      viewW * (0.5 + state.smoothX * 0.08),
      viewH * (0.44 + state.smoothY * 0.06),
      viewH * 0.04,
      viewW * 0.5,
      viewH * 0.5,
      Math.max(viewW, viewH) * 0.72
    );
    bgGrad.addColorStop(0, `rgba(${Math.round(58 + state.pulseEnergy * 40)}, 14, 18, 1)`);
    bgGrad.addColorStop(0.55, "rgba(22, 5, 8, 1)");
    bgGrad.addColorStop(1, "rgba(5, 1, 2, 1)");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, viewW, viewH);

    // Bokeh orbs
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const b of bokehs) {
      b.x = (b.x + b.vx * dt + 1) % 1;
      b.y = (b.y + b.vy * dt + 1) % 1;
      const pulseA = b.alpha * (0.75 + 0.25 * Math.sin(seconds * 1.3 + b.phase)) * (1 + state.pulseEnergy * 0.8);
      ctx.fillStyle = `rgba(255, 165, 175, ${pulseA.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(b.x * viewW, b.y * viewH, b.r * (viewH / 700), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 3D rotation
    const phase = TAU * (seconds / 9.0);
    const autoYaw = state.autoSway ? (9 * Math.PI / 180) * Math.sin(phase) : 0;
    const autoPitch = state.autoSway ? (3 * Math.PI / 180) * Math.cos(phase * 0.5) : 0;
    const yaw = autoYaw + state.dragYaw + state.smoothX * 0.22;
    const pitch = autoPitch + state.dragPitch - state.smoothY * 0.16;

    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);

    const m00 = cy, m01 = sy * sp, m02 = sy * cp;
    const m10 = 0,  m11 = cp,      m12 = -sp;
    const m20 = -sy, m21 = cy * sp, m22 = cy * cp;

    const camZ = 3.2;
    const scale = Math.min(viewW, viewH) * 0.82;
    const cx = viewW * 0.5;
    const cyScreen = viewH * 0.52;

    for (let i = 0; i < numSegs; i++) {
      if (introProgress < arrBirth[i]) {
        projZ[i] = -999;
        continue;
      }
      const bloomT = introProgress >= 1.0 ? 1.0 : smoothstep(arrBStart[i], arrBEnd[i], introProgress);
      const p3 = i * 3;

      const ax = arrA_c[p3] + (arrA_o[p3] - arrA_c[p3]) * bloomT;
      const ay = arrA_c[p3 + 1] + (arrA_o[p3 + 1] - arrA_c[p3 + 1]) * bloomT;
      const az = arrA_c[p3 + 2] + (arrA_o[p3 + 2] - arrA_c[p3 + 2]) * bloomT;

      const bx = arrB_c[p3] + (arrB_o[p3] - arrB_c[p3]) * bloomT;
      const by = arrB_c[p3 + 1] + (arrB_o[p3 + 1] - arrB_c[p3 + 1]) * bloomT;
      const bz = arrB_c[p3 + 2] + (arrB_o[p3 + 2] - arrB_c[p3 + 2]) * bloomT;

      const rax = m00 * ax + m01 * ay + m02 * az;
      const ray = m10 * ax + m11 * ay + m12 * az;
      const raz = m20 * ax + m21 * ay + m22 * az;

      const rbx = m00 * bx + m01 * by + m02 * bz;
      const rby = m10 * bx + m11 * by + m12 * bz;
      const rbz = m20 * bx + m21 * by + m22 * bz;

      const da = camZ - raz;
      const db = camZ - rbz;
      if (da <= 0.3 || db <= 0.3) {
        projZ[i] = -999;
        continue;
      }
      projAx[i] = cx + (rax / da) * scale;
      projAy[i] = cyScreen - (ray / da) * scale;
      projBx[i] = cx + (rbx / db) * scale;
      projBy[i] = cyScreen - (rby / db) * scale;
      projZ[i] = (da + db) * 0.5;
    }

    order.sort((a, b) => projZ[b] - projZ[a]);

    // Draw luminous wireframe strands (additive glow)
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    const baseLw = Math.max(0.8, viewH / 620);
    for (let k = 0; k < numSegs; k++) {
      const i = order[k];
      if (projZ[i] < 0) continue;
      ctx.strokeStyle = segColors[i];
      ctx.lineWidth = baseLw * segWidth[i];
      ctx.beginPath();
      ctx.moveTo(projAx[i], projAy[i]);
      ctx.lineTo(projBx[i], projBy[i]);
      ctx.stroke();
    }
    ctx.restore();

    // Falling rose petals
    ctx.save();
    for (let i = petals.length - 1; i >= 0; i--) {
      const p = petals[i];
      p.x += (p.vx + Math.sin(seconds * 1.4 + i) * 0.012) * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
      if (p.life >= 0) {
        p.life -= dt * 0.7;
        if (p.life <= 0) {
          petals.splice(i, 1);
          continue;
        }
      } else if (p.y > 1.05) {
        p.y = -0.05;
        p.x = rng();
      }
      const alpha = (p.life >= 0 ? p.life : 0.75) * smoothstep(0.1, 0.7, introProgress);
      ctx.save();
      ctx.translate(p.x * viewW, p.y * viewH);
      ctx.rotate(p.rot);
      ctx.fillStyle = `rgba(255, 175, 190, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size * (viewH / 700), p.size * 0.55 * (viewH / 700), 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
