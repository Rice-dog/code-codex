import React, { useEffect, useRef } from "react";
import { DEFAULTS, hexToRgb, normalizeHex } from "./options.mjs";

// Exact 284-vertex vector silhouette of the iconic Cyberpunk 2077 katana-brush wordmark (viewBox 1872 x 480, evenodd):
const CYBERPUNK_WORDMARK_PATH =
  "M707.2 75.5L707.0 112.0L648.3 183.3L647.1 187.9L649.8 191.2L695.9 192.1L712.0 203.0L733.0 186.0L840.0 188.0L858.1 182.1L881.0 182.0L1018.9 191.1L1029.2 199.8L1035.7 211.3L1029.7 221.7L975.9 239.9L938.3 248.3L932.1 253.1L941.3 262.7L1003.1 284.9L1006.6 283.6L1009.3 272.3L1038.2 259.2L1072.3 194.3L1080.1 189.1L1241.0 181.0L1262.0 176.0L1279.6 177.4L1283.0 188.0L1276.2 213.2L1266.7 221.7L1239.3 230.3L1232.4 235.4L1230.9 257.9L1221.1 281.1L1224.0 284.0L1278.2 247.2L1331.3 166.3L1334.9 165.1L1337.9 168.1L1336.1 187.9L1341.7 197.3L1341.9 203.9L1304.3 266.3L1277.7 318.7L1270.9 323.9L1250.4 316.6L1248.0 311.0L1249.8 300.0L1246.0 297.0L1203.9 323.9L1195.3 323.7L1184.2 315.8L1180.1 306.9L1181.1 299.1L1200.9 252.9L1200.2 247.8L1195.0 245.2L1068.3 289.3L1060.0 301.0L1021.7 380.7L1014.2 390.2L978.2 416.2L958.7 447.7L955.1 448.9L954.4 441.4L1021.7 299.7L1021.3 293.7L1015.4 292.4L1005.2 307.2L992.7 317.7L981.1 319.9L923.3 301.7L875.7 278.3L850.1 272.1L843.0 278.0L814.7 340.7L805.4 342.6L794.3 331.7L790.1 316.1L835.7 213.7L832.7 207.3L789.0 207.0L768.9 212.9L750.3 213.3L745.2 218.0L749.1 221.9L806.7 219.3L810.9 224.9L806.2 235.2L795.9 240.9L730.1 247.1L710.8 262.8L719.0 268.0L758.9 262.9L775.1 257.1L797.9 256.1L802.0 261.0L798.0 272.0L785.7 279.7L712.1 294.1L685.9 303.9L676.3 302.7L666.8 294.2L662.1 284.1L673.3 261.3L690.7 239.7L691.9 236.1L689.1 234.1L663.3 247.3L638.2 270.2L586.3 302.3L554.7 329.7L548.3 329.7L530.3 319.7L514.3 306.7L512.0 301.0L514.3 294.3L601.8 182.8L657.2 119.2L667.8 108.8L683.2 100.2L697.2 82.2ZM441.3 97.3L452.0 98.0L474.2 113.8L476.9 119.9L472.7 126.7L443.9 139.9L422.1 139.1L399.3 148.3L295.6 206.6L252.3 227.3L248.1 232.1L250.4 236.6L263.0 239.0L309.0 238.0L386.9 231.9L426.0 224.0L444.3 237.7L459.5 243.5L455.0 219.0L456.1 198.1L476.3 181.3L482.9 180.1L486.9 184.1L487.0 222.0L490.1 225.9L538.4 189.4L572.0 188.0L578.2 190.8L579.6 195.7L575.2 203.2L430.8 375.8L380.6 400.6L377.1 399.9L378.4 395.4L402.8 360.8L456.8 290.8L478.7 267.7L480.6 258.4L468.6 249.4L461.8 248.8L441.9 271.9L209.0 281.0L147.0 288.0L134.3 285.7L99.3 270.7L85.7 260.3L92.1 254.1L105.9 253.9L142.1 240.1L170.7 234.7L200.0 211.0L332.7 150.7L400.4 113.4ZM1671.3 142.3L1675.9 144.1L1675.9 157.9L1667.7 166.7L1633.3 183.3L1596.7 206.7L1545.3 231.3L1541.2 236.0L1548.3 244.7L1573.8 259.2L1577.8 278.2L1612.8 309.2L1617.8 317.2L1636.7 322.3L1649.3 333.7L1668.7 340.3L1678.3 349.7L1695.2 356.8L1697.0 365.0L1690.3 365.7L1675.0 354.0L1656.3 348.7L1643.6 337.4L1628.3 333.7L1610.6 321.4L1569.4 303.6L1493.9 258.1L1487.0 259.0L1481.3 264.3L1453.6 315.6L1446.3 316.7L1438.3 309.7L1436.0 298.0L1441.3 259.3L1486.3 179.3L1515.0 177.0L1522.2 180.8L1522.7 189.7L1511.1 211.1L1512.4 215.6L1517.9 215.9ZM1360.3 191.3L1368.7 193.3L1374.0 199.0L1387.3 247.7L1392.1 252.9L1398.6 249.6L1417.3 213.3L1431.3 193.3L1438.0 191.2L1459.8 194.2L1460.9 199.9L1454.0 215.0L1406.7 299.7L1400.7 305.7L1390.0 309.0L1376.2 305.8L1370.1 292.9L1365.7 268.3L1360.0 264.0L1353.3 267.3L1332.7 302.7L1312.9 306.9L1302.0 306.0L1299.1 300.1L1306.0 286.0L1341.7 222.7L1346.3 209.3L1355.3 194.3ZM876.1 209.1L867.8 214.8L864.1 225.1L865.8 230.2L872.0 233.0L934.9 220.9L947.9 213.9L944.0 210.0ZM1177.1 211.1L1109.3 216.3L1098.3 229.3L1092.4 243.7L1098.9 246.9L1186.7 220.7L1195.2 216.2L1196.2 211.8ZM626.1 219.1L617.8 222.8L599.8 241.8L585.3 258.3L580.8 269.2L591.7 264.7L642.2 229.2L645.9 222.9L644.5 219.5ZM695.1 259.1L691.0 264.0L694.3 269.7L700.7 269.7L706.6 264.6L701.7 259.3ZM1709.4 369.4L1733.6 371.4L1751.2 384.8L1755.6 395.6L1749.3 397.7L1740.7 390.3L1719.3 381.7L1708.8 372.2Z";

const LOGO_VIEW_W = 1872;
const LOGO_VIEW_H = 520;

export interface CyberpunkBootIntroProps {
  duration?: number;
  logoScale?: number;
  glitchIntensity?: number;
  chromaticAberration?: number;
  scanlineIntensity?: number;
  primaryColor?: string;
  accentColor?: string;
  loop?: boolean;
  onFirstFrame?: (() => void) | undefined;
  onComplete?: () => void;
  skipLabel?: string;
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function rgbCss(r: number, g: number, b: number, a = 1): string {
  const ri = Math.round(Math.min(255, Math.max(0, r * 255)));
  const gi = Math.round(Math.min(255, Math.max(0, g * 255)));
  const bi = Math.round(Math.min(255, Math.max(0, b * 255)));
  return a >= 0.999 ? `rgb(${ri}, ${gi}, ${bi})` : `rgba(${ri}, ${gi}, ${bi}, ${a.toFixed(3)})`;
}

// Renders the canonical geometric "2 0 7 7" circuit badge
function strokeSubtitleBadge(
  ctx: CanvasRenderingContext2D,
  progress: number,
  color: string,
  blur: number,
  lineWidth: number,
): void {
  if (progress <= 0.01) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "square";
  ctx.lineJoin = "miter";
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;

  const clipMaxX = 1060 + 585 * Math.min(1, progress * 1.15);
  ctx.beginPath();
  ctx.rect(1060, 330, clipMaxX - 1060, 140);
  ctx.clip();

  ctx.save();
  ctx.globalAlpha *= 0.46;
  ctx.lineWidth = Math.max(1.6, lineWidth * 0.28);
  const traceSegments: ReadonlyArray<[number, number, number]> = [
    [1140, 1220, 396],
    [1146, 1212, 412],
    [1280, 1358, 396],
    [1288, 1350, 412],
    [1408, 1486, 396],
    [1416, 1478, 412],
    [1536, 1612, 404],
  ];
  for (const [x0, x1, y] of traceSegments) {
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  }
  ctx.restore();

  // "2"
  ctx.beginPath();
  ctx.moveTo(1095, 376);
  ctx.lineTo(1104, 365);
  ctx.lineTo(1124, 365);
  ctx.lineTo(1132, 374);
  ctx.lineTo(1132, 385);
  ctx.lineTo(1095, 413);
  ctx.lineTo(1095, 421);
  ctx.lineTo(1133, 421);
  ctx.stroke();

  // "0"
  ctx.beginPath();
  ctx.moveTo(1239, 365);
  ctx.lineTo(1259, 365);
  ctx.lineTo(1267, 374);
  ctx.lineTo(1267, 412);
  ctx.lineTo(1259, 421);
  ctx.lineTo(1239, 421);
  ctx.lineTo(1231, 412);
  ctx.lineTo(1231, 374);
  ctx.closePath();
  ctx.stroke();

  ctx.save();
  ctx.lineWidth = Math.max(2, lineWidth * 0.45);
  ctx.beginPath();
  ctx.moveTo(1249, 384);
  ctx.lineTo(1249, 402);
  ctx.stroke();
  ctx.restore();

  // First "7"
  ctx.beginPath();
  ctx.moveTo(1366, 365);
  ctx.lineTo(1402, 365);
  ctx.lineTo(1402, 373);
  ctx.lineTo(1380, 422);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(1375, 392);
  ctx.lineTo(1396, 392);
  ctx.stroke();

  // Second "7"
  ctx.beginPath();
  ctx.moveTo(1496, 365);
  ctx.lineTo(1532, 365);
  ctx.lineTo(1532, 373);
  ctx.lineTo(1510, 422);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(1505, 392);
  ctx.lineTo(1526, 392);
  ctx.stroke();

  ctx.restore();
}

function buildLogoSprites(
  targetW: number,
  primaryHex: string,
  accentHex: string,
): {
  main: HTMLCanvasElement;
  accentGhost: HTMLCanvasElement;
  magentaGhost: HTMLCanvasElement;
  noSubMain: HTMLCanvasElement;
  accentCoreHex: string;
} {
  const w = Math.max(420, Math.round(targetW));
  const h = Math.max(120, Math.round((w * LOGO_VIEW_H) / LOGO_VIEW_W));
  const scale = w / LOGO_VIEW_W;
  const wordPath = new Path2D(CYBERPUNK_WORDMARK_PATH);

  const [pr, pg, pb] = hexToRgb(primaryHex);
  const [ar, ag, ab] = hexToRgb(accentHex);

  const primaryTop = rgbCss(pr + (1 - pr) * 0.34, pg + (1 - pg) * 0.34, pb + (1 - pb) * 0.28);
  const primaryMid = rgbCss(pr, pg, pb);
  const primaryBot = rgbCss(pr * 0.88, pg * 0.86, pb * 0.82);

  const accentGlow = rgbCss(ar, ag, ab, 0.72);
  const accentMain = rgbCss(ar, ag, ab);
  const accentCoreHex = rgbCss(ar + (1 - ar) * 0.78, ag + (1 - ag) * 0.78, ab + (1 - ab) * 0.78);

  const makeScaledCanvas = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.scale(scale, scale);
    return [c, ctx];
  };

  const renderWordmark = (ctx: CanvasRenderingContext2D, withSubtitle: boolean) => {
    const yGrad = ctx.createLinearGradient(0, 80, 0, 440);
    yGrad.addColorStop(0.0, primaryTop);
    yGrad.addColorStop(0.45, primaryMid);
    yGrad.addColorStop(1.0, primaryBot);

    // 1. Offset 3D Extrusion Bevel
    ctx.save();
    ctx.translate(9.5, 7.0);
    ctx.shadowColor = accentGlow;
    ctx.shadowBlur = 16;
    ctx.fillStyle = accentMain;
    ctx.fill(wordPath, "evenodd");
    ctx.restore();

    // 2. Crisp Obsidian Razor Cut Line
    ctx.save();
    ctx.translate(3.2, 2.4);
    ctx.fillStyle = "#04070d";
    ctx.fill(wordPath, "evenodd");
    ctx.restore();

    // 3. Katana Wordmark Primary Fill + Brush Scratch Texture
    ctx.save();
    ctx.fillStyle = yGrad;
    ctx.fill(wordPath, "evenodd");
    ctx.clip(wordPath, "evenodd");
    ctx.fillStyle = "rgba(10, 14, 20, 0.22)";
    for (let i = 0; i < 28; i++) {
      const sy = 95 + hash01(i * 7.3) * 330;
      const sx = 80 + hash01(i * 13.7) * 1550;
      const sw = 28 + hash01(i * 19.1) * 140;
      ctx.fillRect(sx, sy, sw, 1.8);
    }
    ctx.fillStyle = "rgba(255, 255, 235, 0.32)";
    ctx.fillRect(80, 80, 1700, 18);
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = accentMain;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(1696, 166, 7.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    if (withSubtitle) {
      strokeSubtitleBadge(ctx, 1.0, accentGlow, 26, 13.5);
      strokeSubtitleBadge(ctx, 1.0, accentMain, 12, 8.8);
      strokeSubtitleBadge(ctx, 1.0, accentCoreHex, 3, 4.2);
    }
  };

  const [main, mainCtx] = makeScaledCanvas();
  renderWordmark(mainCtx, true);

  const [noSubMain, noSubCtx] = makeScaledCanvas();
  renderWordmark(noSubCtx, false);

  const [accentGhost, cyanCtx] = makeScaledCanvas();
  cyanCtx.fillStyle = accentMain;
  cyanCtx.shadowColor = accentMain;
  cyanCtx.shadowBlur = 14;
  cyanCtx.fill(wordPath, "evenodd");
  strokeSubtitleBadge(cyanCtx, 1.0, accentMain, 12, 9.0);

  const [magentaGhost, magCtx] = makeScaledCanvas();
  magCtx.fillStyle = "#ff0055";
  magCtx.shadowColor = "#ff0055";
  magCtx.shadowBlur = 14;
  magCtx.fill(wordPath, "evenodd");
  strokeSubtitleBadge(magCtx, 1.0, "#ff0055", 12, 9.0);

  return { main, accentGhost, magentaGhost, noSubMain, accentCoreHex };
}

export const CyberpunkBootIntro: React.FC<CyberpunkBootIntroProps> = ({
  duration = DEFAULTS.introDuration,
  logoScale = DEFAULTS.introLogoScale,
  glitchIntensity = DEFAULTS.introGlitch,
  chromaticAberration = DEFAULTS.introChromatic,
  scanlineIntensity = DEFAULTS.introScanlines,
  primaryColor = DEFAULTS.introPrimaryColor,
  accentColor = DEFAULTS.introAccentColor,
  loop = false,
  onFirstFrame,
  onComplete,
  skipLabel = "ESC / CLICK SKIP",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onFirstFrameRef = useRef(onFirstFrame);
  onFirstFrameRef.current = onFirstFrame;

  const liveParamsRef = useRef({
    duration,
    logoScale,
    glitchIntensity,
    chromaticAberration,
    scanlineIntensity,
    primaryColor: normalizeHex(primaryColor, DEFAULTS.introPrimaryColor),
    accentColor: normalizeHex(accentColor, DEFAULTS.introAccentColor),
    loop,
    skipLabel,
  });

  liveParamsRef.current = {
    duration: Math.max(1.2, Math.min(6.0, duration)),
    logoScale: Math.max(0.45, Math.min(1.65, logoScale)),
    glitchIntensity: Math.max(0, Math.min(2.2, glitchIntensity)),
    chromaticAberration: Math.max(0, Math.min(2.5, chromaticAberration)),
    scanlineIntensity: Math.max(0, Math.min(2.0, scanlineIntensity)),
    primaryColor: normalizeHex(primaryColor, DEFAULTS.introPrimaryColor),
    accentColor: normalizeHex(accentColor, DEFAULTS.introAccentColor),
    loop,
    skipLabel,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      onCompleteRef.current?.();
      return;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let disposed = false;
    let rafId = 0;
    let startMs: number | undefined;
    let firstFrame = true;
    const completeFrame = () => {
      if (!firstFrame) return;
      firstFrame = false;
      onFirstFrameRef.current?.();
    };

    let curW = 0;
    let curH = 0;
    let curDpr = 0;
    let cachedSpriteKey = "";
    let sprites: ReturnType<typeof buildLogoSprites> | null = null;

    const finish = () => {
      if (disposed) return;
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      onCompleteRef.current?.();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === "Escape" || e.key === " " || e.key === "Enter") {
        finish();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const drawSlicedImage = (
      img: HTMLCanvasElement,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
      glitchStrength: number,
      tickSeed: number,
      dropoutProb: number,
    ) => {
      if (glitchStrength <= 0.002) {
        ctx.drawImage(img, dx, dy, dw, dh);
        return;
      }
      const sw = img.width;
      const sh = img.height;
      const bandCount = 18;
      let yNorm = 0;
      for (let b = 0; b < bandCount && yNorm < 1; b++) {
        const stepH = Math.min(1 - yNorm, 0.025 + hash01(tickSeed * 19.3 + b * 7.1) * 0.085);
        const rDrop = hash01(tickSeed * 31.7 + b * 13.9);
        if (rDrop >= dropoutProb) {
          const rShift = hash01(tickSeed * 43.1 + b * 5.7);
          const isSpike = rShift > 0.58;
          const shiftPx = isSpike
            ? (hash01(tickSeed * 61.9 + b * 11.3) * 2 - 1) * dw * 0.085 * glitchStrength
            : (hash01(tickSeed * 17.5 + b * 3.3) * 2 - 1) * dw * 0.012 * glitchStrength;

          const sy = Math.floor(yNorm * sh);
          const sBandH = Math.max(1, Math.ceil(stepH * sh));
          const destY = dy + yNorm * dh;
          const destBandH = stepH * dh + 0.6;
          ctx.drawImage(img, 0, sy, sw, Math.min(sh - sy, sBandH), dx + shiftPx, destY, dw, destBandH);
        }
        yNorm += stepH;
      }
    };

    const renderFrame = (nowMs: number) => {
      if (disposed) return;

      const p = liveParamsRef.current;
      const totalDur = reducedMotion && !p.loop ? Math.min(1.4, p.duration) : p.duration;
      startMs ??= nowMs;
      const elapsedSec = (nowMs - startMs) / 1000;

      if (!p.loop && elapsedSec >= totalDur) {
        finish();
        return;
      }

      const rawCycle = p.loop ? elapsedSec % totalDur : elapsedSec;
      const t = (rawCycle / totalDur) * 2.95;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, window.innerWidth);
      const h = Math.max(2, window.innerHeight);

      if (w !== curW || h !== curH || dpr !== curDpr) {
        curW = w;
        curH = h;
        curDpr = dpr;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const baseMaxPx = Math.min(w * 0.72, 900);
      const rasterPx = Math.max(420, Math.round((baseMaxPx * p.logoScale * dpr) / 32) * 32);
      const spriteKey = `${rasterPx}|${p.primaryColor}|${p.accentColor}`;

      if (!sprites || spriteKey !== cachedSpriteKey) {
        cachedSpriteKey = spriteKey;
        sprites = buildLogoSprites(rasterPx, p.primaryColor, p.accentColor);
      }

      const [pr, pg, pb] = hexToRgb(p.primaryColor);
      const [ar, ag, ab] = hexToRgb(p.accentColor);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const centerX = w * 0.5;

      if (reducedMotion && !p.loop) {
        const fadeOut = t > 2.2 ? 1 - (t - 2.2) / 0.75 : 1;
        ctx.fillStyle = `rgba(3, 5, 10, ${Math.max(0, fadeOut).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = Math.min(1, t / 0.4) * Math.max(0, fadeOut);
        const lw = Math.min(w * 0.66, 840) * p.logoScale;
        const lh = (lw * LOGO_VIEW_H) / LOGO_VIEW_W;
        ctx.drawImage(sprites.main, centerX - lw * 0.5, (h - lh) * 0.48, lw, lh);
        ctx.globalAlpha = 1;
        completeFrame();
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }

      const tick = Math.floor(elapsedSec * 28);
      const shatterT = t > 2.30 ? Math.min(1, (t - 2.30) / 0.65) : 0;

      ctx.save();
      if (shatterT > 0) {
        ctx.beginPath();
        const strips = 28;
        const stripH = h / strips;
        for (let i = 0; i < strips; i++) {
          const threshold = hash01(i * 17.3 + 4.1) * 0.72;
          const localOpen = Math.max(0, (shatterT - threshold) / (1 - threshold));
          if (localOpen < 1) {
            const slideX =
              localOpen > 0
                ? (i % 2 === 0 ? 1 : -1) * Math.pow(localOpen, 1.8) * w * 0.65
                : 0;
            const remW = w * (1 - localOpen * 0.85);
            const sx = (w - remW) * 0.5 + slideX;
            ctx.rect(sx, i * stripH - 0.5, remW, stripH + 1);
          }
        }
        ctx.clip();
      }

      ctx.fillStyle = "#030509";
      ctx.fillRect(0, 0, w, h);

      if (t > 0.38) {
        const bgGlow = ctx.createRadialGradient(
          centerX,
          h * 0.48,
          10,
          centerX,
          h * 0.48,
          Math.max(w, h) * 0.48,
        );
        const pulse = t < 0.52 ? 0.22 : 0.08 * (1 - shatterT);
        bgGlow.addColorStop(0, rgbCss(ar, ag, ab, pulse));
        bgGlow.addColorStop(0.55, rgbCss(pr, pg, pb, pulse * 0.28));
        bgGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = bgGlow;
        ctx.fillRect(0, 0, w, h);
      }

      // Kiroshi HUD corner brackets & boot telemetry
      if (t > 0.04 && shatterT < 0.65 && p.scanlineIntensity > 0.02) {
        const hudAlpha =
          Math.min(1, (t - 0.04) / 0.16) * (1 - shatterT) * Math.min(1.4, p.scanlineIntensity);
        const padX = Math.max(22, w * 0.035);
        const padY = Math.max(20, h * 0.045);
        const rightX = w - padX;

        ctx.save();
        ctx.strokeStyle = `rgba(255, 48, 86, ${Math.min(1, 0.44 * hudAlpha).toFixed(3)})`;
        ctx.lineWidth = 1.5;
        const bLen = 18;
        ctx.beginPath();
        ctx.moveTo(padX, padY + bLen);
        ctx.lineTo(padX, padY);
        ctx.lineTo(padX + bLen, padY);
        ctx.moveTo(rightX - bLen, padY);
        ctx.lineTo(rightX, padY);
        ctx.lineTo(rightX, padY + bLen);
        ctx.moveTo(padX, h - padY - bLen);
        ctx.lineTo(padX, h - padY);
        ctx.lineTo(padX + bLen, h - padY);
        ctx.stroke();

        ctx.font = '600 10.5px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
        ctx.letterSpacing = "0.16em";
        ctx.fillStyle = rgbCss(ar, ag, ab, Math.min(1, 0.75 * hudAlpha));
        const bootLine1 = "KIROSHI OPTICS // ORBITAL UPLINK v2.077";
        const bootLine2 =
          t < 0.38
            ? "BREACHING L1 RELAY: CRYSTAL PALACE..."
            : "LINK ESTABLISHED // SEA OF TRANQUILLITY -> L1";
        ctx.fillText(bootLine1, padX + 10, padY + 18);
        ctx.fillStyle = rgbCss(pr, pg, pb, Math.min(1, 0.82 * hudAlpha));
        ctx.fillText(bootLine2, padX + 10, padY + 34);
        ctx.restore();
      }

      if (t >= 0.32 && t <= 0.48) {
        const lt = (t - 0.32) / 0.16;
        const beamW = w * Math.min(1, lt * 1.8);
        const beamH = lt < 0.55 ? 2 + lt * 10 : Math.max(1, (1 - lt) * 28);
        ctx.save();
        ctx.fillStyle = lt > 0.45 ? p.primaryColor : p.accentColor;
        ctx.shadowColor = p.accentColor;
        ctx.shadowBlur = 24;
        ctx.fillRect(centerX - beamW * 0.5, h * 0.48 - beamH * 0.5, beamW, beamH);
        ctx.restore();
      }

      if (t >= 0.40 && t <= 0.46 && p.glitchIntensity > 0.05) {
        const fAlpha = (1 - Math.abs(t - 0.43) / 0.03) * 0.14 * Math.min(1.5, p.glitchIntensity);
        ctx.fillStyle = rgbCss(pr, pg, pb, Math.max(0, fAlpha));
        ctx.fillRect(0, 0, w, h);
      }

      if (t >= 0.40) {
        const baseW = Math.min(w * 0.68, 860) * p.logoScale;
        const zoom = 1.0 + Math.min(0.032, (t - 0.40) * 0.013);
        const lw = baseW * zoom;
        const lh = (lw * LOGO_VIEW_H) / LOGO_VIEW_W;
        const lx = centerX - lw * 0.5;
        const ly = (h - lh) * 0.485;

        let baseEnvelope = 0;
        if (t < 0.96) {
          baseEnvelope = Math.pow(1 - (t - 0.40) / 0.56, 1.45);
        } else if (t >= 1.66 && t <= 1.77) {
          baseEnvelope = 0.52 * (1 - Math.abs(t - 1.715) / 0.055);
        } else if (shatterT > 0) {
          baseEnvelope = 0.35 + shatterT * 0.95;
        }

        const glitch = baseEnvelope * p.glitchIntensity;
        const chromaEnv =
          (baseEnvelope + (t >= 0.96 && shatterT === 0 ? 0.06 : 0)) * p.chromaticAberration;

        const stutterBlank =
          t < 0.58 && p.glitchIntensity > 0.2 && hash01(tick * 91.7) > 0.86 - 0.08 * p.glitchIntensity;

        if (!stutterBlank) {
          const jitterX = glitch > 0.04 ? (hash01(tick * 23.1) * 2 - 1) * 14 * glitch : 0;
          const jitterY = glitch > 0.12 ? (hash01(tick * 37.9) * 2 - 1) * 4 * glitch : 0;

          if (chromaEnv > 0.02) {
            const splitPx = (4 + 32 * chromaEnv) * (hash01(tick * 11.7) > 0.3 ? 1 : -0.7);
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.globalAlpha = Math.min(0.88, 0.18 + chromaEnv * 0.68);
            drawSlicedImage(
              sprites.accentGhost,
              lx + jitterX - splitPx,
              ly + jitterY - 2 * chromaEnv,
              lw,
              lh,
              glitch * 1.15,
              tick + 101,
              Math.min(0.4, 0.1 * glitch),
            );
            drawSlicedImage(
              sprites.magentaGhost,
              lx + jitterX + splitPx,
              ly + jitterY + 2 * chromaEnv,
              lw,
              lh,
              glitch * 1.15,
              tick + 203,
              Math.min(0.4, 0.1 * glitch),
            );
            ctx.restore();
          }

          const subReady = t >= 1.12;
          const activeSprite = subReady ? sprites.main : sprites.noSubMain;
          const dropout = t < 0.72 ? Math.min(0.45, 0.2 * glitch) : 0;
          drawSlicedImage(activeSprite, lx + jitterX, ly + jitterY, lw, lh, glitch, tick, dropout);

          if (t >= 0.80 && !subReady) {
            const subP = Math.min(1, (t - 0.80) / 0.30);
            const flicker =
              subP < 0.75 && p.glitchIntensity > 0.15 && hash01(tick * 53.3) > 0.72 ? 0.35 : 1.0;
            ctx.save();
            ctx.translate(lx + jitterX, ly + jitterY);
            ctx.scale(lw / LOGO_VIEW_W, lh / LOGO_VIEW_H);
            ctx.globalAlpha = flicker;
            strokeSubtitleBadge(ctx, subP, rgbCss(ar, ag, ab, 0.7), 26, 13.5);
            strokeSubtitleBadge(ctx, subP, p.accentColor, 12, 8.8);
            strokeSubtitleBadge(ctx, subP, sprites.accentCoreHex, 3, 4.2);
            ctx.restore();
          }

          if (glitch > 0.14) {
            const blockCount = Math.min(28, Math.floor(3 + glitch * 12));
            for (let k = 0; k < blockCount; k++) {
              const bx = lx + (hash01(tick * 71.3 + k * 13.1) - 0.08) * lw * 1.16;
              const by = ly + hash01(tick * 83.9 + k * 19.7) * lh;
              const bw = 18 + hash01(tick * 29.3 + k * 7.7) * lw * 0.22 * Math.min(1.6, glitch);
              const bh = 2 + hash01(tick * 47.1 + k * 5.3) * 7;
              const cPick = hash01(tick * 13.3 + k * 23.9);
              ctx.fillStyle =
                cPick < 0.46
                  ? rgbCss(ar, ag, ab, 0.82)
                  : cPick < 0.82
                    ? rgbCss(pr, pg, pb, 0.86)
                    : "rgba(255, 0, 85, 0.78)";
              ctx.fillRect(bx, by, bw, bh);
            }
          }
        }
      }

      if (p.scanlineIntensity > 0.02) {
        const scanAlpha = Math.min(0.55, 0.24 * p.scanlineIntensity);
        ctx.fillStyle = `rgba(0, 0, 0, ${scanAlpha.toFixed(3)})`;
        for (let y = 0; y < h; y += 4) {
          ctx.fillRect(0, y, w, 1.4);
        }
      }

      if (shatterT > 0 && shatterT < 0.95 && p.scanlineIntensity > 0.05) {
        const sparkAlpha = Math.min(0.95, 0.76 * p.scanlineIntensity);
        for (let s = 0; s < 10; s++) {
          const sy = hash01(tick * 41.9 + s * 9.7) * h;
          const sw = w * (0.15 + hash01(tick * 67.1 + s * 3.1) * 0.55) * (1 - shatterT);
          const sx = hash01(tick * 19.7 + s * 14.3) * (w - sw);
          ctx.fillStyle =
            s % 2 === 0 ? rgbCss(ar, ag, ab, sparkAlpha) : rgbCss(pr, pg, pb, sparkAlpha);
          ctx.fillRect(sx, sy, sw, 2.2);
        }
      }

      ctx.restore();

      if (shatterT < 0.3) {
        ctx.save();
        ctx.font = '500 11px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
        ctx.textAlign = "right";
        ctx.fillStyle = "rgba(224, 242, 250, 0.38)";
        ctx.fillText(`[ ${p.skipLabel} ]`, w - Math.max(22, w * 0.04), h - Math.max(20, h * 0.045));
        ctx.restore();
      }

      completeFrame();
      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      onClick={() => onCompleteRef.current?.()}
      role="presentation"
      title={skipLabel}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        width: "100%",
        height: "100%",
        display: "block",
        pointerEvents: "auto",
        cursor: "pointer",
      }}
    />
  );
};

export default CyberpunkBootIntro;
