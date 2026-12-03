import { DEFAULTS, type LunarEarthriseOptions } from "./options.mjs";

// Ultra-fast 192x108 screen-pinned cyberpunk glitch field (shared by both WebGL2 background & Three.js station):
// - Zero layout thrashing on pointermove (rect cached via ResizeObserver; UI hit-test cached per target element).
// - Line-segment rasterization stamps glitch energy from prevUV right up to the instantaneous cursor tip (0ms lag!),
//   and leaves stamped cells PINNED in fixed screen coordinates to flicker & evaporate in place instead of dragging!
// - Left-click stamps a wider, supercharged burst of the exact same horizontal scan-slice cyber-rupture in place.

export const TRAIL_GRID_W = 192;
export const TRAIL_GRID_H = 108;
const TRAIL_ROW_BYTES = TRAIL_GRID_W * 4;

/** The two canvases can consume different versions of the same field. */
export function trailRowsSince(field: CursorGlitchField, version: number): readonly [number, number] {
  if (version < 0) return [0, TRAIL_GRID_H];
  let first = 0;
  let end = TRAIL_GRID_H;
  while (first < end && field.rowVersions[first] <= version) first++;
  while (end > first && field.rowVersions[end - 1] <= version) end--;
  return [first, end];
}

export function trailRowBytes(field: CursorGlitchField, start: number, end: number): Uint8Array {
  return field.data.subarray(start * TRAIL_ROW_BYTES, end * TRAIL_ROW_BYTES);
}

export interface CursorGlitchField {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly rowVersions: Float64Array;
  readonly pointerNorm: { x: number; y: number };
  active: boolean;
  version: number;
  sampleClickGlitchHit: (u: number, v: number, radiusScale?: number) => number;
  triggerClickBurstAt: (u: number, v: number) => void;
  stampMissileGlitchAt: (u: number, v: number, energy: number, radiusScale?: number) => void;
  step: (nowMs: number) => void;
  dispose: () => void;
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function createCursorGlitchField(params: {
  container: HTMLElement;
  optionsRef: { readonly current: LunarEarthriseOptions };
  pausedRef: { readonly current: boolean };
  bootActiveRef: { readonly current: boolean };
  onWake: () => void;
}): CursorGlitchField {
  const { container, optionsRef, pausedRef, bootActiveRef, onWake } = params;

  const cellCount = TRAIL_GRID_W * TRAIL_GRID_H;
  const coreBuf = new Float32Array(cellCount);
  const envBuf = new Float32Array(cellCount);
  const boostBuf = new Float32Array(cellCount);
  const seedBuf = new Uint8Array(cellCount);
  const data = new Uint8Array(cellCount * 4);
  const rowStart = new Uint16Array(TRAIL_GRID_H).fill(TRAIL_GRID_W);
  const rowEnd = new Uint16Array(TRAIL_GRID_H);
  const rowVersions = new Float64Array(TRAIL_GRID_H);

  for (let i = 0; i < cellCount; i++) {
    const s = Math.floor(hash1(i * 1.13) * 255);
    seedBuf[i] = s;
    data[i * 4 + 3] = s;
  }

  const pointerNorm = { x: 0, y: 0 };
  let rectLeft = 0;
  let rectTop = 0;
  let rectW = 1;
  let rectH = 1;
  let vpW = 1;
  let vpH = 1;

  const updateCachedBounds = () => {
    const r = container.getBoundingClientRect();
    rectLeft = r.left;
    rectTop = r.top;
    rectW = Math.max(1, r.width);
    rectH = Math.max(1, r.height);
    vpW = Math.max(1, window.innerWidth);
    vpH = Math.max(1, window.innerHeight);
  };
  updateCachedBounds();

  let prefersReducedMotion = false;
  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  prefersReducedMotion = mediaQuery.matches;
  const handleMotionPref = (e: MediaQueryListEvent) => {
    prefersReducedMotion = e.matches;
    onWake();
  };
  mediaQuery.addEventListener("change", handleMotionPref);

  let lastCheckedTarget: EventTarget | null = null;
  let cachedOverUi = false;
  const isOverUi = (target: EventTarget | null): boolean => {
    if (target === lastCheckedTarget) return cachedOverUi;
    lastCheckedTarget = target;
    cachedOverUi =
      target instanceof Element &&
      Boolean(target.closest(".panel, .utilities, button, input, select, textarea, a, [contenteditable], [role=menu], [role=menubar], [popover]"));
    return cachedOverUi;
  };

  let hasPrev = false;
  let prevU = 0.5;
  let prevV = 0.5;
  let hasLiveCells = false;
  let dirtyUpload = false;
  let lastStepMs = -1;
  let strokeCounter = 1;

  // Stamps an anisotropic horizontal cyber-brush into fixed grid cells around (u, v)
  const stampAt = (
    u: number,
    v: number,
    energy: number,
    radiusScale: number,
    clickBoost: number,
    seedSalt: number,
  ) => {
    const cx = u * (TRAIL_GRID_W - 1);
    const cy = v * (TRAIL_GRID_H - 1);
    // Horizontal scanline-oriented footprint (wider X than Y so trails naturally form horizontal glitch bands)
    const rxCore = Math.max(1.8, (4.8 + clickBoost * 4.6) * radiusScale);
    const ryCore = Math.max(1.4, (3.2 + clickBoost * 2.8) * radiusScale);
    const rxEnv = rxCore + 4.2 * radiusScale + 1.5;
    const ryEnv = ryCore + 1.8 * radiusScale + 1.0;

    const x0 = Math.max(0, Math.floor(cx - rxEnv));
    const x1 = Math.min(TRAIL_GRID_W - 1, Math.ceil(cx + rxEnv));
    const y0 = Math.max(0, Math.floor(cy - ryEnv));
    const y1 = Math.min(TRAIL_GRID_H - 1, Math.ceil(cy + ryEnv));

    for (let gy = y0; gy <= y1; gy++) {
      const dy = gy - cy;
      const nyEnv = dy / ryEnv;
      if (Math.abs(nyEnv) >= 1.0) continue;

      const nyEnvSq = nyEnv * nyEnv;
      const reach = rxEnv * Math.sqrt(1.0 - nyEnvSq);
      // Round outwards and keep the original ellipse test at the boundary.
      const rowX0 = Math.max(x0, Math.floor(cx - reach));
      const rowX1 = Math.min(x1, Math.ceil(cx + reach));
      rowStart[gy] = Math.min(rowStart[gy], rowX0);
      rowEnd[gy] = Math.max(rowEnd[gy], rowX1 + 1);
      rowVersions[gy] = field.version + 1;

      // Per-row ragged horizontal reach so every stamped spot & click has jagged cybernetic scan-wings!
      const rowJitter = 0.55 + 0.85 * hash1(gy * 13.7 + seedSalt);
      const rowRxCore = rxCore * rowJitter;
      const nyCore = dy / ryCore;
      const rowOff = gy * TRAIL_GRID_W;

      for (let gx = rowX0; gx <= rowX1; gx++) {
        const dx = gx - cx;
        const nxEnv = dx / rxEnv;
        const dEnvSq = nxEnv * nxEnv + nyEnvSq;
        if (dEnvSq >= 1.0) continue;

        const idx = rowOff + gx;
        const envVal = Math.min(1.0, (1.0 - dEnvSq) * 1.35);
        if (envVal > envBuf[idx]) {
          envBuf[idx] = envVal;
        }

        const nxCore = dx / rowRxCore;
        const dCore = Math.max(Math.abs(nxCore), Math.abs(nyCore));
        let newC = coreBuf[idx];
        let newB = boostBuf[idx];
        if (dCore < 1.0) {
          const falloff = 1.0 - dCore * dCore * 0.72;
          const cVal = Math.min(1.0, energy * falloff);
          if (cVal >= newC * 0.85) {
            if (cVal > newC) {
              newC = cVal;
              coreBuf[idx] = newC;
            }
            seedBuf[idx] = ((seedSalt * 37 + gy * 19 + gx * 7) & 255) >>> 0;
          }
          if (clickBoost > 0 && falloff * clickBoost > newB) {
            newB = Math.min(1.0, falloff * clickBoost);
            boostBuf[idx] = newB;
          }
        }
        const o = idx * 4;
        data[o] = Math.min(255, Math.round(newC * 255));
        data[o + 1] = Math.min(255, Math.round(envBuf[idx] * 255));
        data[o + 2] = Math.min(255, Math.round(newB * 255));
        data[o + 3] = seedBuf[idx];
      }
    }
    if (!hasLiveCells) {
      lastStepMs = performance.now();
    }
    hasLiveCells = true;
    dirtyUpload = true;
    field.active = true;
    field.version++;
  };

  const handlePointerMove = (e: PointerEvent) => {
    pointerNorm.x = (e.clientX / vpW) * 2 - 1;
    pointerNorm.y = 1 - (e.clientY / vpH) * 2;

    const opts = optionsRef.current ?? DEFAULTS;
    const u = (e.clientX - rectLeft) / rectW;
    const v = 1 - (e.clientY - rectTop) / rectH;
    const inBounds = u >= 0 && u <= 1 && v >= 0 && v <= 1;

    if (
      !inBounds ||
      prefersReducedMotion ||
      pausedRef.current ||
      bootActiveRef.current ||
      opts.cursorGlitch <= 0.01 ||
      isOverUi(e.target)
    ) {
      hasPrev = false;
      if (opts.parallaxStrength > 0 && !prefersReducedMotion) {
        onWake();
      }
      return;
    }

    if (hasPrev) {
      const du = u - prevU;
      const dv = v - prevV;
      const dist = Math.hypot(du, dv);
      if (dist > 0.0005 && dist < 0.48) {
        // Instant cursor-tip lock: rasterize continuous segment right up to live (u, v)
        const speedBoost = Math.min(1.0, 0.58 + dist * 16.0);
        const steps = Math.min(28, Math.max(1, Math.ceil(dist * 115)));
        strokeCounter = (strokeCounter + 1) & 1023;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          stampAt(
            prevU + du * t,
            prevV + dv * t,
            speedBoost,
            opts.cursorRadius,
            0,
            strokeCounter + s * 0.31,
          );
        }
      }
    } else {
      // Zero 1-event delay: ignite immediately on the very first pixel of cursor motion!
      strokeCounter = (strokeCounter + 1) & 1023;
      stampAt(u, v, 0.72, opts.cursorRadius * 0.92, 0, strokeCounter);
    }

    prevU = u;
    prevV = v;
    hasPrev = true;
    onWake();
  };

  // Stamps a compact, localized cyber-glitch flicker right beside a malfunctioning in-flight missile
  // (`clickBoost = 0` so `boostBuf` stays 0 and NEVER chain-triggers other nearby missiles!)
  const stampMissileGlitchAt = (u: number, v: number, energy: number, radiusScale = 0.45) => {
    if (u < 0.005 || u > 0.995 || v < 0.005 || v > 0.995) return;
    const opts = optionsRef.current ?? DEFAULTS;
    if (prefersReducedMotion || pausedRef.current || bootActiveRef.current || opts.cursorGlitch <= 0.01) {
      return;
    }
    strokeCounter = (strokeCounter + 11) & 1023;
    const rEff = Math.max(0.32, radiusScale * Math.sqrt(Math.max(0.5, opts.cursorRadius)));
    stampAt(u, v, Math.min(1.0, energy), rEff, 0, strokeCounter);
    const wingU = Math.min(0.995, Math.max(0.005, u + (hash1(strokeCounter + 4.3) - 0.5) * 0.026));
    const wingV = Math.min(0.995, Math.max(0.005, v + (hash1(strokeCounter + 9.7) - 0.5) * 0.012));
    stampAt(wingU, wingV, Math.min(1.0, energy * 0.92), rEff * 0.85, 0, strokeCounter + 5.1);
  };

  const triggerClickBurstAt = (u: number, v: number) => {
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    const opts = optionsRef.current ?? DEFAULTS;
    if (opts.cursorGlitch <= 0.01 || opts.cursorClickPulse <= 0.01) return;

    strokeCounter = (strokeCounter + 17) & 1023;
    const pulse = Math.min(1.8, opts.cursorClickPulse);
    // Stamp supercharged central cyber-rupture + 6 tight horizontal scan-tear wings pinned around click spot
    stampAt(u, v, 1.0, opts.cursorRadius * (1.08 + 0.24 * pulse), Math.min(1.0, 0.96 * pulse), strokeCounter);
    for (let k = 0; k < 6; k++) {
      const wingX = (hash1(strokeCounter + k * 7.1) - 0.5) * 0.064 * opts.cursorRadius * pulse;
      const wingY = (hash1(strokeCounter + k * 13.3) - 0.5) * 0.030 * opts.cursorRadius * pulse;
      stampAt(
        Math.min(0.995, Math.max(0.005, u + wingX)),
        Math.min(0.995, Math.max(0.005, v + wingY)),
        0.98,
        opts.cursorRadius * (0.82 + 0.22 * pulse),
        Math.min(1.0, 0.86 * pulse),
        strokeCounter + k * 3.7,
      );
    }

    prevU = u;
    prevV = v;
    hasPrev = true;
    onWake();
  };

  // Left-click: supercharged burst of horizontal scan-tear & digital corruption right at click spot!
  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || prefersReducedMotion || pausedRef.current || bootActiveRef.current) return;
    if (rectW <= 2 || rectH <= 2) updateCachedBounds();
    pointerNorm.x = (e.clientX / vpW) * 2 - 1;
    pointerNorm.y = 1 - (e.clientY / vpH) * 2;
    if (isOverUi(e.target)) return;

    const u = (e.clientX - rectLeft) / rectW;
    const v = 1 - (e.clientY - rectTop) / rectH;
    triggerClickBurstAt(u, v);
  };

  const handlePointerReset = () => {
    pointerNorm.x = 0;
    pointerNorm.y = 0;
    hasPrev = false;
    onWake();
  };

  const ro = new ResizeObserver(() => updateCachedBounds());
  ro.observe(container);
  window.addEventListener("resize", updateCachedBounds, { passive: true });
  window.addEventListener("scroll", updateCachedBounds, { passive: true });
  window.addEventListener("pointermove", handlePointerMove, { passive: true });
  window.addEventListener("pointerdown", handlePointerDown, { passive: true });
  window.addEventListener("pointerleave", handlePointerReset);
  document.addEventListener("mouseleave", handlePointerReset);
  window.addEventListener("blur", handlePointerReset);

  const field: CursorGlitchField = {
    width: TRAIL_GRID_W,
    height: TRAIL_GRID_H,
    data,
    rowVersions,
    pointerNorm,
    active: false,
    version: 0,
    // Queries ONLY left-click glitch burst energy (`boostBuf`); mouse-move sliding trails (`coreBuf`) return 0!
    sampleClickGlitchHit(u: number, v: number, radiusScale = 1.0): number {
      if (!hasLiveCells || u < -0.04 || u > 1.04 || v < -0.04 || v > 1.04) {
        return 0;
      }
      const rScale = Math.max(0.35, radiusScale);
      const cx = u * (TRAIL_GRID_W - 1);
      const cy = v * (TRAIL_GRID_H - 1);
      // Match visual horizontal scanline jitter reach of click-bursts in bloom.frag / compositeMat
      const rx = Math.max(2, Math.ceil(2.8 * rScale));
      const ry = Math.max(1, Math.ceil(1.8 * rScale));
      const x0 = Math.max(0, Math.floor(cx - rx));
      const x1 = Math.min(TRAIL_GRID_W - 1, Math.ceil(cx + rx));
      const y0 = Math.max(0, Math.floor(cy - ry));
      const y1 = Math.min(TRAIL_GRID_H - 1, Math.ceil(cy + ry));

      let peak = 0;
      for (let gy = y0; gy <= y1; gy++) {
        const ny = (gy - cy) / (ry + 0.5);
        const rowOff = gy * TRAIL_GRID_W;
        for (let gx = x0; gx <= x1; gx++) {
          const b = boostBuf[rowOff + gx];
          if (b <= 0.04) continue;
          const nx = (gx - cx) / (rx + 0.5);
          const distSq = nx * nx + ny * ny;
          if (distSq >= 1.0) continue;
          const val = b * (1.0 - distSq * 0.50);
          if (val > peak) peak = val;
        }
      }
      return peak;
    },
    triggerClickBurstAt,
    stampMissileGlitchAt,
    step(nowMs: number) {
      if (Math.abs(nowMs - lastStepMs) < 1.0) return;
      const dt = lastStepMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - lastStepMs) / 1000)) : 0.016;
      lastStepMs = nowMs;

      const opts = optionsRef.current ?? DEFAULTS;
      if (prefersReducedMotion || bootActiveRef.current || opts.cursorGlitch <= 0.01) {
        if (hasLiveCells) {
          coreBuf.fill(0);
          envBuf.fill(0);
          boostBuf.fill(0);
          rowStart.fill(TRAIL_GRID_W);
          rowEnd.fill(0);
          rowVersions.fill(field.version + 1);
          for (let i = 0; i < cellCount; i++) {
            const o = i * 4;
            data[o] = 0;
            data[o + 1] = 0;
            data[o + 2] = 0;
          }
          hasLiveCells = false;
          field.active = false;
          field.version++;
        }
        return;
      }

      if (!hasLiveCells) {
        field.active = false;
        return;
      }

      // Exponential in-place evaporation; click-burst cells sustain ~2x longer so single left-clicks stay crisp & vivid!
      const linger = Math.max(0.10, opts.cursorTrailDecay ?? 0.42);
      const decay = Math.exp((-dt * 3.2) / linger);
      const envDecay = Math.exp((-dt * 2.8) / linger);
      const boostDecay = Math.exp((-dt * 1.52) / linger);

      let anyAlive = false;
      // The brush expands each row's span. Evaporation shrinks it to the surviving cells.
      for (let y = 0; y < TRAIL_GRID_H; y++) {
        const start = rowStart[y];
        const end = rowEnd[y];
        if (start >= end) continue;
        rowVersions[y] = field.version + 1;

        let rowAlive = false;
        const rowOffset = y * TRAIL_GRID_W;
        for (let x = start; x < end; x++) {
          const i = rowOffset + x;
          let c = coreBuf[i];
          let e = envBuf[i];
          if (e <= 0.003 && c <= 0.003) continue;

          const prevB = boostBuf[i];
          const boostMix = prevB > 0.01 ? Math.min(1.0, prevB * 1.45) : 0.0;
          const cellDecay = decay + (boostDecay - decay) * boostMix;
          const cellEnvDecay = envDecay + (boostDecay - envDecay) * boostMix;

          c *= cellDecay;
          e *= cellEnvDecay;
          const b = prevB * boostDecay;

          const o = i * 4;
          if (e < 0.004 && c < 0.004) {
            coreBuf[i] = 0;
            envBuf[i] = 0;
            boostBuf[i] = 0;
            data[o] = 0;
            data[o + 1] = 0;
            data[o + 2] = 0;
          } else {
            coreBuf[i] = c;
            envBuf[i] = e;
            boostBuf[i] = b;
            data[o] = Math.min(255, Math.round(c * 255));
            data[o + 1] = Math.min(255, Math.round(e * 255));
            data[o + 2] = Math.min(255, Math.round(b * 255));
            data[o + 3] = seedBuf[i];
            rowAlive = true;
          }
        }
        if (!rowAlive) {
          rowStart[y] = TRAIL_GRID_W;
          rowEnd[y] = 0;
          continue;
        }
        anyAlive = true;

        let first = start;
        let last = end - 1;
        while (coreBuf[rowOffset + first] <= 0.003 && envBuf[rowOffset + first] <= 0.003) first++;
        while (coreBuf[rowOffset + last] <= 0.003 && envBuf[rowOffset + last] <= 0.003) last--;
        rowStart[y] = first;
        rowEnd[y] = last + 1;
      }

      hasLiveCells = anyAlive;
      field.active = anyAlive || dirtyUpload;
      field.version++;
      dirtyUpload = false;
    },
    dispose() {
      mediaQuery.removeEventListener("change", handleMotionPref);
      ro.disconnect();
      window.removeEventListener("resize", updateCachedBounds);
      window.removeEventListener("scroll", updateCachedBounds);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointerleave", handlePointerReset);
      document.removeEventListener("mouseleave", handlePointerReset);
      window.removeEventListener("blur", handlePointerReset);
    },
  };

  return field;
}
