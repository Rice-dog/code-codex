import React, { useEffect, useRef, useState } from "react";
import {
  DEFAULTS,
  renderColors,
  normalizeOptions,
  type LunarEarthriseOptions,
} from "./options.mjs";
import noiseLutFrag from "../../shaders/noise-lut.frag?raw";
import planetBakeFrag from "../../shaders/planet-bake.frag?raw";
import lunarBakeFrag from "../../shaders/lunar-bake.frag?raw";
import sceneFrag from "../../shaders/scene.frag?raw";
import bloomFrag from "../../shaders/bloom.frag?raw";
import { startCanvas2DFallback, type Canvas2DFallbackHandle } from "./canvas2d-fallback";
import { startCrystalPalace3DLayer, type CrystalPalaceExhibitFrame, type CrystalPalaceExhibitPoint } from "./crystal-palace-3d";
import { CyberpunkBootIntro } from "./cyberpunk-boot-intro";
import {
  createCursorGlitchField,
  TRAIL_GRID_H,
  TRAIL_GRID_W,
  trailRowBytes,
  trailRowsSince,
  type CursorGlitchField,
} from "./cursor-glitch-field";
import {
  createPlanetaryStrikeSystem,
  SCAR_TEX_H,
  SCAR_TEX_W,
  type PlanetaryStrikeSystem,
} from "./planetary-strike-system";

export { CyberpunkBootIntro };
export type { LunarEarthriseOptions };
export type StationStatus = "preparing" | "running" | "waiting-for-context" | "retrying" | "degraded";

export interface LunarEarthriseProps extends Partial<LunarEarthriseOptions> {
  className?: string;
  style?: React.CSSProperties;
  width?: number | string;
  height?: number | string;
  paused?: boolean;
  interactive?: boolean;
  salvoTrigger?: number;
  showBootIntro?: boolean;
  introReplay?: number;
  onOpeningFrame?: (() => void) | undefined;
  onStationReady?: () => void;
  onStationStatus?: (status: StationStatus) => void;
  settingsRevision?: { readonly current: number };
  lifetimeSignal?: AbortSignal;
  onBootComplete?: () => void;
  onSceneReady?: () => void;
  onSceneLost?: () => void;
  // Provide a frame on mount to enable the exhibit-only groups.
  stationExhibitFrame?: CrystalPalaceExhibitFrame;
  onStationExhibitPoints?: (points: readonly CrystalPalaceExhibitPoint[]) => void;
  children?: React.ReactNode;
  onError?: (error: Error) => void;
}

const FULLSCREEN_VERT_GL2 = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUV;
void main() {
  vUV = aPos;
  gl_Position = vec4(aPos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FULLSCREEN_VERT_GL1 = `attribute vec2 aPos;
varying vec2 vUV;
void main() {
  vUV = aPos;
  gl_Position = vec4(aPos * 2.0 - 1.0, 0.0, 1.0);
}
`;

function downgradeFragToGL1(src: string, hasStdDerivatives: boolean): string {
  const header = hasStdDerivatives ? "#extension GL_OES_standard_derivatives : enable\n" : "";
  return src
    .replace(/^#version 300 es\s*\r?\n/, header)
    .replace(/\bin\s+vec2\s+vUV\s*;/g, "varying vec2 vUV;")
    .replace(/\bout\s+vec4\s+fragColor\s*;\s*\r?\n?/g, "")
    .replace(/\btexture\s*\(/g, "texture2D(")
    .replace(/\bfragColor\b/g, "gl_FragColor");
}

const DEFAULT_ATLAS_WIDTH = 2048;
const DEFAULT_ATLAS_HEIGHT = 1024;
const NOISE_LUT_SIZE = 512;
const LUNAR_BAKE_W = 2048;
const LUNAR_BAKE_H = 384;

type GLContext = WebGL2RenderingContext | WebGLRenderingContext;

interface RenderTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

function isWebGL2(gl: GLContext): gl is WebGL2RenderingContext {
  return typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
}

function compileShader(gl: GLContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("Failed to allocate WebGL shader.");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

function linkProgram(gl: GLContext, vs: WebGLShader, fragSrc: string): WebGLProgram {
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(fs);
    throw new Error("Failed to allocate WebGL program.");
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.bindAttribLocation(prog, 0, "aPos");
  gl.linkProgram(prog);
  gl.deleteShader(fs);
  return prog;
}

function createRenderTarget(
  gl: GLContext,
  width: number,
  height: number,
  halfFloatType: number | null,
): RenderTarget {
  const createWithFormat = (internalFormat: number, format: number, type: number): RenderTarget | null => {
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (!complete) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return null;
    }
    return { fbo, tex, width, height };
  };

  if (halfFloatType !== null) {
    const internalFmt = isWebGL2(gl) ? gl.RGBA16F : gl.RGBA;
    const hdrTarget = createWithFormat(internalFmt, gl.RGBA, halfFloatType);
    if (hdrTarget) return hdrTarget;
  }

  const ldrInternal = isWebGL2(gl) ? gl.RGBA8 : gl.RGBA;
  const ldrTarget = createWithFormat(ldrInternal, gl.RGBA, gl.UNSIGNED_BYTE);
  if (!ldrTarget) {
    throw new Error("Failed to create complete WebGL framebuffer.");
  }
  return ldrTarget;
}

function destroyRenderTarget(gl: GLContext, target: RenderTarget | null): void {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.tex);
}

export const LunarEarthrise: React.FC<LunarEarthriseProps> = ({
  className = "",
  style,
  width = "100%",
  height = "100%",
  paused = false,
  interactive = true,
  salvoTrigger = 0,
  showBootIntro = false,
  introReplay = 0,
  onOpeningFrame,
  onStationReady,
  onStationStatus,
  settingsRevision,
  lifetimeSignal,
  onBootComplete,
  onSceneReady,
  onSceneLost,
  stationExhibitFrame,
  onStationExhibitPoints,
  children,
  onError,
  ...rawOptions
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stationMountRef = useRef<HTMLDivElement | null>(null);
  const [bootActive, setBootActive] = useState<boolean>(showBootIntro);

  useEffect(() => {
    if (showBootIntro || introReplay > 0) {
      bootEndRequested.current = false;
      setBootActive(true);
    }
  }, [showBootIntro, introReplay]);

  const normalized = normalizeOptions(rawOptions);
  const colors = renderColors(normalized);
  const optionsRef = useRef<LunarEarthriseOptions>(normalized);
  const colorsRef = useRef(colors);
  const pausedRef = useRef<boolean>(paused);
  const exhibitRef = useRef(stationExhibitFrame);
  exhibitRef.current = stationExhibitFrame;
  const onExhibitPointsRef = useRef(onStationExhibitPoints);
  onExhibitPointsRef.current = onStationExhibitPoints;
  const bootActiveRef = useRef<boolean>(bootActive);
  const sceneReadyRef = useRef(false);
  const bootEndRequested = useRef(false);
  const onSceneReadyRef = useRef(onSceneReady);
  const onSceneLostRef = useRef(onSceneLost);
  const stationCallbacks = useRef({ onStationReady, onStationStatus, settingsRevision });
  const onStationSettingsChange = useRef<(() => void) | null>(null);
  const onBootCompleteRef = useRef(onBootComplete);
  const onErrorRef = useRef<LunarEarthriseProps["onError"]>(onError);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const wakeStationRef = useRef<(() => void) | null>(null);
  const requestSalvoRef = useRef<((opts: LunarEarthriseOptions) => void) | null>(null);
  const pipelineReadyRef = useRef(false);
  const glitchFieldRef = useRef<CursorGlitchField | null>(null);
  const strikeSystemRef = useRef<PlanetaryStrikeSystem | null>(null);
  if (!strikeSystemRef.current) {
    strikeSystemRef.current = createPlanetaryStrikeSystem();
  }
  optionsRef.current = normalized;
  colorsRef.current = colors;
  pausedRef.current = paused;
  bootActiveRef.current = bootActive;
  onErrorRef.current = onError;
  onSceneReadyRef.current = onSceneReady;
  onSceneLostRef.current = onSceneLost;
  stationCallbacks.current = { onStationReady, onStationStatus, settingsRevision };
  onBootCompleteRef.current = onBootComplete;

  useEffect(() => {
    wakeLoopRef.current?.();
    wakeStationRef.current?.();
  }, [
    paused,
    bootActive,
    normalized.earthScale,
    normalized.earthOffsetY,
    normalized.rotationSpeed,
    normalized.cloudDensity,
    normalized.continentWarmth,
    normalized.atmosphereIntensity,
    normalized.atmosphereThickness,
    normalized.glintIntensity,
    normalized.sunElevation,
    normalized.horizonHeight,
    normalized.rockDensity,
    normalized.rockSharpness,
    normalized.horizonRimGlow,
    normalized.earthshine,
    normalized.sceneBrightness,
    normalized.bloomStrength,
    normalized.filmGrain,
    normalized.cursorGlitch,
    normalized.cursorRadius,
    normalized.cursorTrailDecay,
    normalized.cursorSlice,
    normalized.cursorChromatic,
    normalized.cursorStrobe,
    normalized.cursorClickPulse,
    normalized.cursorPrimaryColor,
    normalized.cursorSecondaryColor,
    normalized.missileRate,
    normalized.missileSalvo,
    normalized.missileScale,
    normalized.missileSpeed,
    normalized.missileArc,
    normalized.missileTrail,
    normalized.missileImpact,
    normalized.missileOriginMix,
    normalized.missileColor,
    normalized.missileImpactColor,
    normalized.parallaxStrength,
    normalized.dpr,
    normalized.stationScale,
    normalized.stationOrbitSpeed,
    normalized.stationOffsetX,
    normalized.stationOffsetY,
    normalized.stationTilt,
    normalized.stationPitch,
    normalized.stationGlow,
    normalized.atmosphereColor,
    normalized.landTintColor,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !interactive) return;

    const field = createCursorGlitchField({
      container,
      optionsRef,
      pausedRef,
      bootActiveRef,
      onWake: () => {
        wakeLoopRef.current?.();
        wakeStationRef.current?.();
      },
    });
    glitchFieldRef.current = field;

    return () => {
      glitchFieldRef.current = null;
      field.dispose();
    };
  }, [interactive]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    sceneReadyRef.current = false;
    const notifySceneReady = () => {
      if (sceneReadyRef.current) return;
      sceneReadyRef.current = true;
      onSceneReadyRef.current?.();
      if (bootEndRequested.current) {
        bootEndRequested.current = false;
        setBootActive(false);
        onBootCompleteRef.current?.();
      }
    };
    const allowStationDraw = () => {
      pipelineReadyRef.current = true;
      wakeStationRef.current?.();
    };

    const ctxAttrs: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    };

    const gl: GLContext | null =
      canvas.getContext("webgl2", ctxAttrs) ||
      canvas.getContext("webgl", ctxAttrs) ||
      (canvas.getContext("experimental-webgl", ctxAttrs) as WebGLRenderingContext | null);

    if (!gl) {
      const cpuHandle: Canvas2DFallbackHandle | null = startCanvas2DFallback({
        container,
        canvas,
        optionsRef,
        pausedRef,
      });
      if (!cpuHandle) {
        onErrorRef.current?.(new Error("Graphics context could not be initialized."));
        notifySceneReady();
        allowStationDraw();
        return;
      }
      wakeLoopRef.current = cpuHandle.wake;
      allowStationDraw();
      const readyFrame = window.requestAnimationFrame(notifySceneReady);
      return () => {
        window.cancelAnimationFrame(readyFrame);
        pipelineReadyRef.current = false;
        wakeLoopRef.current = null;
        cpuHandle.dispose();
      };
    }

    const gl2 = isWebGL2(gl);
    canvas.dataset.renderer = gl2 ? "webgl2" : "webgl1";

    let disposed = false;
    let contextLost = false;
    let rafId = 0;
    let inViewport = true;
    let prefersReducedMotion = false;
    let needsSingleDraw = true;
    let compileTimer = 0;
    let landScanFrame = 0;
    let landScanTimer = 0;
    let landReadBuffer: WebGLBuffer | null = null;
    let landReadFence: WebGLSync | null = null;
    let landGridReady = false;
    const pendingSalvos: LunarEarthriseOptions[] = [];

    let vbo: WebGLBuffer | null = null;
    let lutProg: WebGLProgram | null = null;
    let bakeProg: WebGLProgram | null = null;
    let lunarProg: WebGLProgram | null = null;
    let sceneProg: WebGLProgram | null = null;
    let bloomProg: WebGLProgram | null = null;

    let noiseLutTex: WebGLTexture | null = null;
    let planetTex: WebGLTexture | null = null;
    let scarTex: WebGLTexture | null = null;
    let uploadedScarVersion = -1;
    let trailTex: WebGLTexture | null = null;
    let uploadedTrailVersion = -1;
    let lunarTarget: RenderTarget | null = null;
    let cachedLunarKey = "";

    let sceneTarget: RenderTarget | null = null;
    let bloomA: RenderTarget | null = null;
    let bloomB: RenderTarget | null = null;
    let halfFloatType: number | null = null;
    let sceneOptions: LunarEarthriseOptions | undefined;
    let compositeOptions: LunarEarthriseOptions | undefined;
    let staticScene: {
      target: RenderTarget; options: LunarEarthriseOptions; time: number; x: number; y: number; scars: number;
    } | undefined;

    let bakeLutLoc: WebGLUniformLocation | null = null;
    let lunarLocs: Record<string, WebGLUniformLocation | null> = {};
    let sceneLocs: Record<string, WebGLUniformLocation | null> = {};
    let bloomLocs: Record<string, WebGLUniformLocation | null> = {};

    let simTime = 0;
    let strikeClock = 0;
    let strobePhase = 0;
    const strikeSystem = strikeSystemRef.current!;
    const requestSalvo = (opts: LunarEarthriseOptions) => {
      if (!landGridReady) {
        pendingSalvos.push(opts);
        return;
      }
      strikeSystem.triggerSalvo(simTime, opts);
      wakeLoopRef.current?.();
      wakeStationRef.current?.();
    };
    requestSalvoRef.current = requestSalvo;
    let lastTimestamp = 0;
    let fpsFrames = 0;
    let fpsStartMs = 0;
    let cachedRectW = Math.max(1, container.clientWidth || 1);
    let cachedRectH = Math.max(1, container.clientHeight || 1);
    const currentParallax = { x: 0, y: 0 };
    const glitchHitQuery = {
      aspect: 16 / 9,
      parallaxX: 0,
      parallaxY: 0,
      sampleClickGlitchHit: (u: number, v: number, radiusScale?: number) =>
        glitchFieldRef.current ? glitchFieldRef.current.sampleClickGlitchHit(u, v, radiusScale) : 0,
      stampMissileGlitch: (u: number, v: number, energy: number, radiusScale?: number) => {
        glitchFieldRef.current?.stampMissileGlitchAt(u, v, energy, radiusScale);
      },
    };

    const cancelPendingGpuWork = () => {
      window.clearTimeout(compileTimer);
      window.cancelAnimationFrame(landScanFrame);
      window.clearTimeout(landScanTimer);
      if (isWebGL2(gl)) {
        if (landReadFence) gl.deleteSync(landReadFence);
        if (landReadBuffer) gl.deleteBuffer(landReadBuffer);
      }
      landReadFence = null;
      landReadBuffer = null;
      landScanFrame = 0;
      landGridReady = false;
    };

    const cleanupGpuResources = () => {
      cancelPendingGpuWork();
      destroyRenderTarget(gl, lunarTarget);
      destroyRenderTarget(gl, sceneTarget);
      destroyRenderTarget(gl, bloomA);
      destroyRenderTarget(gl, bloomB);
      lunarTarget = null;
      sceneTarget = null;
      bloomA = null;
      bloomB = null;
      cachedLunarKey = "";
      sceneOptions = undefined;
      compositeOptions = undefined;
      staticScene = undefined;
      uploadedTrailVersion = -1;
      uploadedScarVersion = -1;

      if (noiseLutTex) {
        gl.deleteTexture(noiseLutTex);
        noiseLutTex = null;
      }
      if (planetTex) {
        gl.deleteTexture(planetTex);
        planetTex = null;
      }
      if (scarTex) {
        gl.deleteTexture(scarTex);
        scarTex = null;
      }
      if (trailTex) {
        gl.deleteTexture(trailTex);
        trailTex = null;
      }
      if (lutProg) {
        gl.deleteProgram(lutProg);
        lutProg = null;
      }
      if (bakeProg) {
        gl.deleteProgram(bakeProg);
        bakeProg = null;
      }
      if (lunarProg) {
        gl.deleteProgram(lunarProg);
        lunarProg = null;
      }
      if (sceneProg) {
        gl.deleteProgram(sceneProg);
        sceneProg = null;
      }
      if (bloomProg) {
        gl.deleteProgram(bloomProg);
        bloomProg = null;
      }
      if (vbo) {
        gl.deleteBuffer(vbo);
        vbo = null;
      }
    };

    const bindQuad = () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    };

    const failPipeline = (err: unknown) => {
      cleanupGpuResources();
      pendingSalvos.length = 0;
      requestSalvoRef.current = null;
      onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)));
      allowStationDraw();
      notifySceneReady();
    };

    const finishPipeline = (): boolean => {
      try {
        if (!lutProg || !bakeProg || !lunarProg || !sceneProg || !bloomProg) {
          throw new Error("WebGL programs could not be initialized.");
        }
        if (gl2) {
          const floatBuf = gl.getExtension("EXT_color_buffer_float");
          const floatLin = gl.getExtension("OES_texture_float_linear");
          halfFloatType = floatBuf && floatLin ? gl.HALF_FLOAT : null;
        } else {
          const hfExt = gl.getExtension("OES_texture_half_float");
          const hfLin = gl.getExtension("OES_texture_half_float_linear");
          gl.getExtension("EXT_color_buffer_half_float");
          halfFloatType = hfExt && hfLin ? hfExt.HALF_FLOAT_OES : null;
        }

        vbo = gl.createBuffer();
        if (!vbo) throw new Error("Failed to allocate vertex buffer.");
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 2, 0, 0, 2]), gl.STATIC_DRAW);

        bakeLutLoc = gl.getUniformLocation(bakeProg, "uNoiseLut");

        lunarLocs = {
          uAspect: gl.getUniformLocation(lunarProg, "uAspect"),
          uSunElevation: gl.getUniformLocation(lunarProg, "uSunElevation"),
          uHorizonHeight: gl.getUniformLocation(lunarProg, "uHorizonHeight"),
          uRockDensity: gl.getUniformLocation(lunarProg, "uRockDensity"),
          uRockSharpness: gl.getUniformLocation(lunarProg, "uRockSharpness"),
          uHorizonRimGlow: gl.getUniformLocation(lunarProg, "uHorizonRimGlow"),
          uEarthshine: gl.getUniformLocation(lunarProg, "uEarthshine"),
          uAtmosphereColor: gl.getUniformLocation(lunarProg, "uAtmosphereColor"),
        };

        sceneLocs = {
          uPlanetAtlas: gl.getUniformLocation(sceneProg, "uPlanetAtlas"),
          uNoiseLut: gl.getUniformLocation(sceneProg, "uNoiseLut"),
          uLunarTex: gl.getUniformLocation(sceneProg, "uLunarTex"),
          uScarTex: gl.getUniformLocation(sceneProg, "uScarTex"),
          uResolution: gl.getUniformLocation(sceneProg, "uResolution"),
          uParallax: gl.getUniformLocation(sceneProg, "uParallax"),
          uTime: gl.getUniformLocation(sceneProg, "uTime"),
          uEarthScale: gl.getUniformLocation(sceneProg, "uEarthScale"),
          uEarthOffsetY: gl.getUniformLocation(sceneProg, "uEarthOffsetY"),
          uCloudDensity: gl.getUniformLocation(sceneProg, "uCloudDensity"),
          uContinentWarmth: gl.getUniformLocation(sceneProg, "uContinentWarmth"),
          uAtmosphereIntensity: gl.getUniformLocation(sceneProg, "uAtmosphereIntensity"),
          uAtmosphereThickness: gl.getUniformLocation(sceneProg, "uAtmosphereThickness"),
          uGlintIntensity: gl.getUniformLocation(sceneProg, "uGlintIntensity"),
          uSunElevation: gl.getUniformLocation(sceneProg, "uSunElevation"),
          uHorizonHeight: gl.getUniformLocation(sceneProg, "uHorizonHeight"),
          uRockDensity: gl.getUniformLocation(sceneProg, "uRockDensity"),
          uRockSharpness: gl.getUniformLocation(sceneProg, "uRockSharpness"),
          uHorizonRimGlow: gl.getUniformLocation(sceneProg, "uHorizonRimGlow"),
          uEarthshine: gl.getUniformLocation(sceneProg, "uEarthshine"),
          uAtmosphereColor: gl.getUniformLocation(sceneProg, "uAtmosphereColor"),
          uLandTintColor: gl.getUniformLocation(sceneProg, "uLandTintColor"),
          uStrikeConfig: gl.getUniformLocation(sceneProg, "uStrikeConfig"),
          uMissileColor: gl.getUniformLocation(sceneProg, "uMissileColor"),
          uImpactColor: gl.getUniformLocation(sceneProg, "uImpactColor"),
          uStrikeS0: gl.getUniformLocation(sceneProg, "uStrikeS0"),
          uStrikeE0: gl.getUniformLocation(sceneProg, "uStrikeE0"),
          uStrikeP0: gl.getUniformLocation(sceneProg, "uStrikeP0"),
          uStrikeB0: gl.getUniformLocation(sceneProg, "uStrikeB0"),
          uStrikeS1: gl.getUniformLocation(sceneProg, "uStrikeS1"),
          uStrikeE1: gl.getUniformLocation(sceneProg, "uStrikeE1"),
          uStrikeP1: gl.getUniformLocation(sceneProg, "uStrikeP1"),
          uStrikeB1: gl.getUniformLocation(sceneProg, "uStrikeB1"),
          uStrikeS2: gl.getUniformLocation(sceneProg, "uStrikeS2"),
          uStrikeE2: gl.getUniformLocation(sceneProg, "uStrikeE2"),
          uStrikeP2: gl.getUniformLocation(sceneProg, "uStrikeP2"),
          uStrikeB2: gl.getUniformLocation(sceneProg, "uStrikeB2"),
          uStrikeS3: gl.getUniformLocation(sceneProg, "uStrikeS3"),
          uStrikeE3: gl.getUniformLocation(sceneProg, "uStrikeE3"),
          uStrikeP3: gl.getUniformLocation(sceneProg, "uStrikeP3"),
          uStrikeB3: gl.getUniformLocation(sceneProg, "uStrikeB3"),
          uStrikeS4: gl.getUniformLocation(sceneProg, "uStrikeS4"),
          uStrikeE4: gl.getUniformLocation(sceneProg, "uStrikeE4"),
          uStrikeP4: gl.getUniformLocation(sceneProg, "uStrikeP4"),
          uStrikeB4: gl.getUniformLocation(sceneProg, "uStrikeB4"),
          uStrikeS5: gl.getUniformLocation(sceneProg, "uStrikeS5"),
          uStrikeE5: gl.getUniformLocation(sceneProg, "uStrikeE5"),
          uStrikeP5: gl.getUniformLocation(sceneProg, "uStrikeP5"),
          uStrikeB5: gl.getUniformLocation(sceneProg, "uStrikeB5"),
        };

        bloomLocs = {
          uInputTex: gl.getUniformLocation(bloomProg, "uInputTex"),
          uBloomTex: gl.getUniformLocation(bloomProg, "uBloomTex"),
          uTrailTex: gl.getUniformLocation(bloomProg, "uTrailTex"),
          uTexelSize: gl.getUniformLocation(bloomProg, "uTexelSize"),
          uPass: gl.getUniformLocation(bloomProg, "uPass"),
          uBloomStrength: gl.getUniformLocation(bloomProg, "uBloomStrength"),
          uSceneBrightness: gl.getUniformLocation(bloomProg, "uSceneBrightness"),
          uFilmGrain: gl.getUniformLocation(bloomProg, "uFilmGrain"),
          uTime: gl.getUniformLocation(bloomProg, "uTime"),
          uCursorParams: gl.getUniformLocation(bloomProg, "uCursorParams"),
          uCursorTiming: gl.getUniformLocation(bloomProg, "uCursorTiming"),
          uCursorColorA: gl.getUniformLocation(bloomProg, "uCursorColorA"),
          uCursorColorB: gl.getUniformLocation(bloomProg, "uCursorColorB"),
        };

        // Texture-unit assignments belong to each program and survive binds and draws.
        gl.useProgram(sceneProg);
        gl.uniform1i(sceneLocs.uPlanetAtlas, 0);
        gl.uniform1i(sceneLocs.uNoiseLut, 1);
        gl.uniform1i(sceneLocs.uLunarTex, 2);
        gl.uniform1i(sceneLocs.uScarTex, 3);
        gl.useProgram(bloomProg);
        gl.uniform1i(bloomLocs.uInputTex, 0);
        gl.uniform1i(bloomLocs.uBloomTex, 1);
        gl.uniform1i(bloomLocs.uTrailTex, 2);

        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        bindQuad();

        // 1. Bake 512x512 seamless Perlin-Worley LUT (< 1.5ms)
        const lutTarget = createRenderTarget(gl, NOISE_LUT_SIZE, NOISE_LUT_SIZE, halfFloatType);
        noiseLutTex = lutTarget.tex;
        gl.bindTexture(gl.TEXTURE_2D, noiseLutTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

        gl.bindFramebuffer(gl.FRAMEBUFFER, lutTarget.fbo);
        gl.viewport(0, 0, NOISE_LUT_SIZE, NOISE_LUT_SIZE);
        gl.useProgram(lutProg);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.deleteFramebuffer(lutTarget.fbo);

        // 2. Bake 2048x1024 16-bit float planetary SDF & cauliflower cloud atlas (< 3ms)
        const maxTex = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || DEFAULT_ATLAS_WIDTH;
        const atlasW = Math.min(DEFAULT_ATLAS_WIDTH, maxTex);
        const atlasH = Math.max(DEFAULT_ATLAS_HEIGHT, atlasW >> 1);
        const bakeTarget = createRenderTarget(gl, atlasW, atlasH, halfFloatType);
        planetTex = bakeTarget.tex;

        gl.bindTexture(gl.TEXTURE_2D, planetTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        gl.bindFramebuffer(gl.FRAMEBUFFER, bakeTarget.fbo);
        gl.viewport(0, 0, atlasW, atlasH);
        gl.useProgram(bakeProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, noiseLutTex);
        gl.uniform1i(bakeLutLoc, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.deleteFramebuffer(bakeTarget.fbo);

        // 3. Allocate 2048x384 lunar horizon FBO (baked on demand when lunar params change)
        lunarTarget = createRenderTarget(gl, Math.min(LUNAR_BAKE_W, maxTex), LUNAR_BAKE_H, halfFloatType);
        cachedLunarKey = "";

        // 4. Allocate 192x108 screen-pinned cyber glitch trail texture (< 0.02ms upload only when dirty)
        trailTex = gl.createTexture();
        if (!trailTex) throw new Error("Failed to allocate cursor trail texture.");
        gl.bindTexture(gl.TEXTURE_2D, trailTex);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl2 ? gl.RGBA8 : gl.RGBA,
          TRAIL_GRID_W,
          TRAIL_GRID_H,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          new Uint8Array(TRAIL_GRID_W * TRAIL_GRID_H * 4),
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        uploadedTrailVersion = -1;

        // 5. Allocate 16x3 exact 16-bit continental crater table texture (rendered analytically at native 4K DPI!)
        scarTex = gl.createTexture();
        if (!scarTex) throw new Error("Failed to allocate continental scar texture.");
        gl.bindTexture(gl.TEXTURE_2D, scarTex);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl2 ? gl.RGBA8 : gl.RGBA,
          SCAR_TEX_W,
          SCAR_TEX_H,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          strikeSystem.scarData,
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        uploadedScarVersion = strikeSystem.scarVersion;

        return true;
      } catch (err) {
        failPipeline(err);
        return false;
      }
    };

    const startPipeline = () => {
      requestSalvoRef.current = requestSalvo;
      try {
        const hasStdDeriv = gl2 || Boolean(gl.getExtension("OES_standard_derivatives"));
        const prepFrag = (src: string) => (gl2 ? src : downgradeFragToGL1(src, hasStdDeriv));
        const vert = compileShader(gl, gl.VERTEX_SHADER, gl2 ? FULLSCREEN_VERT_GL2 : FULLSCREEN_VERT_GL1);
        try {
          lutProg = linkProgram(gl, vert, prepFrag(noiseLutFrag));
          bakeProg = linkProgram(gl, vert, prepFrag(planetBakeFrag));
          lunarProg = linkProgram(gl, vert, prepFrag(lunarBakeFrag));
          sceneProg = linkProgram(gl, vert, prepFrag(sceneFrag));
          bloomProg = linkProgram(gl, vert, prepFrag(bloomFrag));
        } finally {
          gl.deleteShader(vert);
        }

        const programs = [lutProg, bakeProg, lunarProg, sceneProg, bloomProg];
        const parallelCompile = gl.getExtension("KHR_parallel_shader_compile");
        const checkPrograms = () => {
          if (disposed || contextLost || gl.isContextLost()) return;
          try {
            if (parallelCompile && programs.some(
              (program) => !gl.getProgramParameter(program, parallelCompile.COMPLETION_STATUS_KHR),
            )) {
              compileTimer = window.setTimeout(checkPrograms, 16);
              return;
            }
            for (const program of programs) {
              if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                throw new Error(gl.getProgramInfoLog(program) || "Unknown GLSL link error");
              }
            }
            if (finishPipeline()) {
              handleResize();
              allowStationDraw();
            }
          } catch (err) {
            failPipeline(err);
          }
        };
        if (parallelCompile) {
          compileTimer = window.setTimeout(checkPrograms, 0);
        } else {
          checkPrograms();
        }
      } catch (err) {
        failPipeline(err);
      }
    };

    const finishLandScan = (bytes: Uint8Array) => {
      strikeSystem.setPlanetLandGrid(bytes, 256, 128);
      landGridReady = true;
      for (const opts of pendingSalvos.splice(0)) strikeSystem.triggerSalvo(simTime, opts);
      wakeLoopRef.current?.();
      wakeStationRef.current?.();
    };

    const startLandScan = (allowAsync = true) => {
      landScanFrame = 0;
      if (disposed || contextLost || gl.isContextLost() || !bakeProg || !noiseLutTex) return;
      const width = 256;
      const height = 128;
      const bytes = new Uint8Array(width * height * 4);
      let target: RenderTarget | null = null;
      let readSynchronously = true;
      try {
        target = createRenderTarget(gl, width, height, null);
        bindQuad();
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
        gl.viewport(0, 0, width, height);
        gl.useProgram(bakeProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, noiseLutTex);
        gl.uniform1i(bakeLutLoc, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        if (allowAsync && isWebGL2(gl)) {
          const buffer = gl.createBuffer();
          if (buffer) {
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
            gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes.byteLength, gl.STREAM_READ);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
            const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            if (fence) {
              landReadBuffer = buffer;
              landReadFence = fence;
              readSynchronously = false;
              gl.flush();

              const pollReadback = () => {
                if (disposed || contextLost || gl.isContextLost()) return;
                const status = gl.clientWaitSync(fence, 0, 0);
                if (status === gl.TIMEOUT_EXPIRED) {
                  landScanTimer = window.setTimeout(pollReadback, 16);
                  return;
                }
                if (status !== gl.WAIT_FAILED) {
                  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
                  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
                  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
                }
                gl.deleteSync(fence);
                gl.deleteBuffer(buffer);
                landReadFence = null;
                landReadBuffer = null;
                if (status === gl.WAIT_FAILED) startLandScan(false);
                else finishLandScan(bytes);
              };
              landScanTimer = window.setTimeout(pollReadback, 0);
            } else {
              gl.deleteBuffer(buffer);
            }
          }
        }
        if (readSynchronously) {
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        }
      } catch (err) {
        requestSalvoRef.current = null;
        pendingSalvos.length = 0;
        onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)));
        return;
      } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        destroyRenderTarget(gl, target);
      }
      if (readSynchronously) finishLandScan(bytes);
    };

    const syncRenderTargets = (): { width: number; height: number } => {
      const opts = optionsRef.current ?? DEFAULTS;
      const dprCap = Math.min(window.devicePixelRatio || 1, opts.dpr);
      const targetW = Math.max(2, Math.round(cachedRectW * dprCap));
      const targetH = Math.max(2, Math.round(cachedRectH * dprCap));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      if (!sceneTarget || sceneTarget.width !== targetW || sceneTarget.height !== targetH) {
        destroyRenderTarget(gl, sceneTarget);
        destroyRenderTarget(gl, bloomA);
        destroyRenderTarget(gl, bloomB);

        const bloomW = Math.max(1, targetW >> 1);
        const bloomH = Math.max(1, targetH >> 1);
        sceneTarget = createRenderTarget(gl, targetW, targetH, halfFloatType);
        bloomA = createRenderTarget(gl, bloomW, bloomH, halfFloatType);
        bloomB = createRenderTarget(gl, bloomW, bloomH, halfFloatType);
      }

      return { width: targetW, height: targetH };
    };

    const drawFrame = (nowMs: number) => {
      rafId = 0;
      if (disposed || contextLost || !lunarProg || !sceneProg || !bloomProg || !planetTex || !noiseLutTex || !lunarTarget || !vbo) {
        return;
      }

      const opts = optionsRef.current;
      const dt = lastTimestamp > 0 ? Math.min(0.05, Math.max(0, (nowMs - lastTimestamp) / 1000)) : 0.016;
      lastTimestamp = nowMs;

      const motionActive = !pausedRef.current && !prefersReducedMotion && opts.rotationSpeed > 0;
      if (motionActive) {
        simTime += dt * opts.rotationSpeed;
      }
      if (!pausedRef.current && !prefersReducedMotion) {
        strikeClock += dt;
        strobePhase += dt * opts.cursorStrobe;
      }

      const field = glitchFieldRef.current;
      field?.step(nowMs);

      const pNorm = field?.pointerNorm;
      const targetPx = prefersReducedMotion || !pNorm ? 0 : pNorm.x * opts.parallaxStrength;
      const targetPy = prefersReducedMotion || !pNorm ? 0 : pNorm.y * opts.parallaxStrength;
      const damp = 1 - Math.exp(-Math.max(dt, 0.008) * 6.5);
      currentParallax.x += (targetPx - currentParallax.x) * damp;
      currentParallax.y += (targetPy - currentParallax.y) * damp;

      const glitchSystemEnabled =
        !prefersReducedMotion && !bootActiveRef.current && opts.cursorGlitch > 0.01;
      glitchHitQuery.aspect = cachedRectW / Math.max(cachedRectH, 1);
      glitchHitQuery.parallaxX = currentParallax.x;
      glitchHitQuery.parallaxY = currentParallax.y;

      if (landGridReady) {
        strikeSystem.step(
          dt,
          simTime,
          opts,
          pausedRef.current || prefersReducedMotion || bootActiveRef.current,
          glitchSystemEnabled ? glitchHitQuery : null,
        );
      }

      if (field && trailTex && field.version !== uploadedTrailVersion) {
        const [start, end] = trailRowsSince(field, uploadedTrailVersion);
        uploadedTrailVersion = field.version;
        if (end > start) {
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, trailTex);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, start, TRAIL_GRID_W, end - start,
            gl.RGBA, gl.UNSIGNED_BYTE, trailRowBytes(field, start, end));
        }
      }

      const trailActive = Boolean(field?.active) && glitchSystemEnabled;
      const colors = colorsRef.current;
      if (scarTex && strikeSystem.scarVersion !== uploadedScarVersion) {
        uploadedScarVersion = strikeSystem.scarVersion;
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, scarTex);
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          SCAR_TEX_W,
          SCAR_TEX_H,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          strikeSystem.scarData,
        );
      }

      const { width: w, height: h } = syncRenderTargets();
      if (!sceneTarget || !bloomA || !bloomB) return;

      const aspect = Math.round((w / Math.max(h, 1)) * 1000) / 1000;

      // Re-bake static lunar horizon ONLY if lunar parameters or aspect changed!
      const nextLunarKey = `${aspect}:${opts.sunElevation}:${opts.horizonHeight}:${opts.rockDensity}:${opts.rockSharpness}:${opts.horizonRimGlow}:${opts.earthshine}:${opts.atmosphereColor}`;
      if (nextLunarKey !== cachedLunarKey) {
        cachedLunarKey = nextLunarKey;
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, lunarTarget.fbo);
        gl.viewport(0, 0, lunarTarget.width, lunarTarget.height);
        gl.useProgram(lunarProg);
        gl.uniform1f(lunarLocs.uAspect, w / Math.max(h, 1));
        gl.uniform1f(lunarLocs.uSunElevation, opts.sunElevation);
        gl.uniform1f(lunarLocs.uHorizonHeight, opts.horizonHeight);
        gl.uniform1f(lunarLocs.uRockDensity, opts.rockDensity);
        gl.uniform1f(lunarLocs.uRockSharpness, opts.rockSharpness);
        gl.uniform1f(lunarLocs.uHorizonRimGlow, opts.horizonRimGlow);
        gl.uniform1f(lunarLocs.uEarthshine, opts.earthshine);
        gl.uniform3f(lunarLocs.uAtmosphereColor, ...colors.atmosphere);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      const strikesLive = strikeSystem.hasActiveStrikes && !prefersReducedMotion;
      const renderScene = strikesLive || !staticScene || staticScene.target !== sceneTarget ||
        staticScene.options !== opts || staticScene.time !== simTime || staticScene.scars !== uploadedScarVersion ||
        staticScene.x !== currentParallax.x || staticScene.y !== currentParallax.y;
      if (renderScene) {
        // 1. Render the HDR background when its complete input changes.
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.fbo);
        gl.viewport(0, 0, w, h);
        gl.useProgram(sceneProg);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, planetTex);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, noiseLutTex);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, lunarTarget.tex);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, scarTex);

        gl.uniform2f(sceneLocs.uResolution, w, h);
        gl.uniform2f(sceneLocs.uParallax, currentParallax.x, currentParallax.y);
        gl.uniform1f(sceneLocs.uTime, simTime);
        if (sceneOptions !== opts) {
          sceneOptions = opts;
          gl.uniform1f(sceneLocs.uEarthScale, opts.earthScale);
          gl.uniform1f(sceneLocs.uEarthOffsetY, opts.earthOffsetY);
          gl.uniform1f(sceneLocs.uCloudDensity, opts.cloudDensity);
          gl.uniform1f(sceneLocs.uContinentWarmth, opts.continentWarmth);
          gl.uniform1f(sceneLocs.uAtmosphereIntensity, opts.atmosphereIntensity);
          gl.uniform1f(sceneLocs.uAtmosphereThickness, opts.atmosphereThickness);
          gl.uniform1f(sceneLocs.uGlintIntensity, opts.glintIntensity);
          gl.uniform1f(sceneLocs.uSunElevation, opts.sunElevation);
          gl.uniform1f(sceneLocs.uHorizonHeight, opts.horizonHeight);
          gl.uniform1f(sceneLocs.uRockDensity, opts.rockDensity);
          gl.uniform1f(sceneLocs.uRockSharpness, opts.rockSharpness);
          gl.uniform1f(sceneLocs.uHorizonRimGlow, opts.horizonRimGlow);
          gl.uniform1f(sceneLocs.uEarthshine, opts.earthshine);
          gl.uniform3f(sceneLocs.uAtmosphereColor, ...colors.atmosphere);
          gl.uniform3f(sceneLocs.uLandTintColor, ...colors.land);
          gl.uniform3f(sceneLocs.uMissileColor, ...colors.missile);
          gl.uniform3f(sceneLocs.uImpactColor, ...colors.impact);
        }
        gl.uniform4f(sceneLocs.uStrikeConfig, strikesLive ? 1.0 : 0.0,
          opts.missileTrail, opts.missileImpact, strikeClock);
        if (strikesLive) {
          const sl = strikeSystem.slots;
          gl.uniform4fv(sceneLocs.uStrikeS0, sl[0].sVec);
          gl.uniform4fv(sceneLocs.uStrikeE0, sl[0].eVec);
          gl.uniform4fv(sceneLocs.uStrikeP0, sl[0].pVec);
          gl.uniform4fv(sceneLocs.uStrikeB0, sl[0].bVec);
          gl.uniform4fv(sceneLocs.uStrikeS1, sl[1].sVec);
          gl.uniform4fv(sceneLocs.uStrikeE1, sl[1].eVec);
          gl.uniform4fv(sceneLocs.uStrikeP1, sl[1].pVec);
          gl.uniform4fv(sceneLocs.uStrikeB1, sl[1].bVec);
          gl.uniform4fv(sceneLocs.uStrikeS2, sl[2].sVec);
          gl.uniform4fv(sceneLocs.uStrikeE2, sl[2].eVec);
          gl.uniform4fv(sceneLocs.uStrikeP2, sl[2].pVec);
          gl.uniform4fv(sceneLocs.uStrikeB2, sl[2].bVec);
          gl.uniform4fv(sceneLocs.uStrikeS3, sl[3].sVec);
          gl.uniform4fv(sceneLocs.uStrikeE3, sl[3].eVec);
          gl.uniform4fv(sceneLocs.uStrikeP3, sl[3].pVec);
          gl.uniform4fv(sceneLocs.uStrikeB3, sl[3].bVec);
          gl.uniform4fv(sceneLocs.uStrikeS4, sl[4].sVec);
          gl.uniform4fv(sceneLocs.uStrikeE4, sl[4].eVec);
          gl.uniform4fv(sceneLocs.uStrikeP4, sl[4].pVec);
          gl.uniform4fv(sceneLocs.uStrikeB4, sl[4].bVec);
          gl.uniform4fv(sceneLocs.uStrikeS5, sl[5].sVec);
          gl.uniform4fv(sceneLocs.uStrikeE5, sl[5].eVec);
          gl.uniform4fv(sceneLocs.uStrikeP5, sl[5].pVec);
          gl.uniform4fv(sceneLocs.uStrikeB5, sl[5].bVec);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        staticScene = strikesLive || motionActive ? undefined : {
          target: sceneTarget, options: opts, time: simTime, scars: uploadedScarVersion,
          x: currentParallax.x, y: currentParallax.y,
        };
      }

      gl.useProgram(bloomProg);
      if (compositeOptions !== opts) {
        compositeOptions = opts;
        gl.uniform1f(bloomLocs.uBloomStrength, opts.bloomStrength);
        gl.uniform1f(bloomLocs.uSceneBrightness, opts.sceneBrightness);
        gl.uniform1f(bloomLocs.uFilmGrain, opts.filmGrain);
        gl.uniform4f(bloomLocs.uCursorParams, opts.cursorGlitch, opts.cursorRadius, opts.cursorSlice, opts.cursorChromatic);
        gl.uniform3f(bloomLocs.uCursorColorA, ...colors.cursorPrimary);
        gl.uniform3f(bloomLocs.uCursorColorB, ...colors.cursorSecondary);
      }
      gl.uniform1f(bloomLocs.uTime, simTime);
      gl.uniform2f(bloomLocs.uCursorTiming, strobePhase, trailActive ? 1.0 : 0.0);

      if (renderScene && opts.bloomStrength > 0) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, sceneTarget.tex);
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
        gl.viewport(0, 0, bloomA.width, bloomA.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTarget.tex);
        gl.uniform2f(bloomLocs.uTexelSize, 1 / bloomA.width, 1 / bloomA.height);
        gl.uniform1i(bloomLocs.uPass, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // 3. Bloom Vertical Blur + Optical Glint Streak -> bloomB
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomB.fbo);
        gl.viewport(0, 0, bloomB.width, bloomB.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
        gl.uniform2f(bloomLocs.uTexelSize, 1 / bloomB.width, 1 / bloomB.height);
        gl.uniform1i(bloomLocs.uPass, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // 4. Final ACES Tone-Mapped Composite -> Default Backbuffer
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTarget.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, opts.bloomStrength > 0 ? bloomB.tex : sceneTarget.tex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, trailTex);
      gl.uniform2f(bloomLocs.uTexelSize, 1 / w, 1 / h);
      gl.uniform1i(bloomLocs.uPass, 2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (!sceneReadyRef.current && !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0) {
        notifySceneReady();
        landScanFrame = window.requestAnimationFrame(() => startLandScan());
      }

      needsSingleDraw = false;

      fpsFrames++;
      if (fpsStartMs === 0) fpsStartMs = nowMs;
      else if (nowMs - fpsStartMs >= 500) {
        canvas.dataset.fps = String(Math.round((fpsFrames * 1000) / (nowMs - fpsStartMs)));
        fpsFrames = 0;
        fpsStartMs = nowMs;
      }

      const parallaxSettling =
        Math.abs(targetPx - currentParallax.x) > 0.00008 ||
        Math.abs(targetPy - currentParallax.y) > 0.00008;

      const strikesRunning =
        !pausedRef.current &&
        !prefersReducedMotion &&
        !bootActiveRef.current &&
        (opts.missileRate > 0.01 || strikeSystem.hasActiveStrikes);

      if (
        !document.hidden &&
        inViewport &&
        (motionActive || parallaxSettling || trailActive || strikesRunning)
      ) {
        rafId = window.requestAnimationFrame(drawFrame);
      } else {
        lastTimestamp = 0;
      }
    };

    const scheduleFrame = () => {
      if (disposed || contextLost) return;
      if (document.hidden || !inViewport) {
        needsSingleDraw = true;
        return;
      }
      if (!rafId) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    wakeLoopRef.current = () => {
      needsSingleDraw = true;
      scheduleFrame();
    };

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    prefersReducedMotion = mediaQuery.matches;
    const handleMotionPref = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      needsSingleDraw = true;
      scheduleFrame();
    };
    mediaQuery.addEventListener("change", handleMotionPref);



    const handleVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        lastTimestamp = 0;
      } else {
        lastTimestamp = 0;
        if (needsSingleDraw || !pausedRef.current) {
          scheduleFrame();
        }
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      if (disposed || contextLost) return;
      contextLost = true;
      pipelineReadyRef.current = false;
      sceneReadyRef.current = false;
      onSceneLostRef.current?.();
      cleanupGpuResources();
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const handleContextRestored = () => {
      contextLost = false;
      lastTimestamp = 0;
      startPipeline();
    };

    const handleResize = () => {
      cachedRectW = Math.max(1, container.clientWidth || 1);
      cachedRectH = Math.max(1, container.clientHeight || 1);
      needsSingleDraw = true;
      scheduleFrame();
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    window.addEventListener("resize", handleResize);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        inViewport = entry.isIntersecting;
        if (inViewport) {
          lastTimestamp = 0;
          scheduleFrame();
        } else if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      { threshold: 0.01 },
    );
    intersectionObserver.observe(container);

    document.addEventListener("visibilitychange", handleVisibility);
    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);

    // StrictMode can dispose the probe mount before it queues any driver work.
    queueMicrotask(() => {
      if (!disposed && !contextLost) startPipeline();
    });

    return () => {
      disposed = true;
      pipelineReadyRef.current = false;
      requestSalvoRef.current = null;
      wakeLoopRef.current = null;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      mediaQuery.removeEventListener("change", handleMotionPref);
      resizeObserver.disconnect();
      window.removeEventListener("resize", handleResize);
      intersectionObserver.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      cleanupGpuResources();
      // A detached canvas will never resume. Keep effect replays on a live
      // canvas compatible with React's development Strict Mode.
      if (!canvas.isConnected) gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    const stationMount = stationMountRef.current;
    if (!container || !stationMount || lifetimeSignal?.aborted) return;

    let disposed = false;
    let stationHandle: ReturnType<typeof startCrystalPalace3DLayer> = null;
    let stationCanvas: HTMLCanvasElement | null = null;
    let status: StationStatus = "preparing";
    let retryCount = 0;
    let generation = 0;
    let lost = false;
    let timer: number | undefined;
    const publish = (next: StationStatus) => {
      status = next;
      stationCallbacks.current.onStationStatus?.(next);
    };
    const cancel = () => {
      generation++;
      window.clearTimeout(timer);
      timer = undefined;
    };
    const releaseStationRenderer = () => {
      wakeStationRef.current = null;
      const handle = stationHandle;
      stationHandle = null;
      handle?.dispose();
    };
    const disposeStation = () => {
      stationCanvas?.removeEventListener("webglcontextlost", handleLost);
      stationCanvas?.removeEventListener("webglcontextrestored", handleRestored);
      stationCanvas?.remove();
      stationCanvas = null;
      releaseStationRenderer();
    };
    const currentRevision = () => stationCallbacks.current.settingsRevision?.current ?? 0;
    const isCurrent = (attempt: number, revision: number) =>
      !disposed && !lost && attempt === generation && revision === currentRevision();
    const scheduleRetry = () => {
      if (disposed || lost || timer !== undefined) return;
      if (retryCount >= 2) {
        publish("degraded");
        return;
      }
      publish("retrying");
      const attempt = generation;
      const revision = currentRevision();
      timer = window.setTimeout(() => {
        timer = undefined;
        if (!isCurrent(attempt, revision)) return;
        retryCount++;
        start();
      }, 300 * (retryCount + 1));
    };
    const start = () => {
      if (disposed || lost) return;
      const attempt = ++generation;
      const revision = currentRevision();
      const needsFrame = Boolean(exhibitRef.current) || optionsRef.current.stationScale > 0.01;
      let awaitingFrame = true;
      const failed = () => {
        if (disposed || lost || attempt !== generation) return;
        if (status === "retrying" && !isCurrent(attempt, revision)) return;
        cancel();
        disposeStation();
        scheduleRetry();
      };
      const canvas = document.createElement("canvas");
      canvas.dataset.lunarStation = "true";
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.cssText = "position:absolute;inset:0;z-index:1;display:block;width:100%;height:100%;pointer-events:none";
      canvas.addEventListener("webglcontextlost", handleLost);
      canvas.addEventListener("webglcontextrestored", handleRestored);
      stationCanvas = canvas;
      stationMount.append(canvas);
      try {
        stationHandle = startCrystalPalace3DLayer({
          container,
          canvas,
          optionsRef,
          colorsRef,
          pausedRef,
          bootActiveRef,
          glitchFieldRef,
          strikeSystemRef,
          pipelineReadyRef,
          exhibitRef,
          onFirstFrame: () => {
            if (!awaitingFrame || disposed || lost || attempt !== generation) return;
            if (status === "retrying" && !isCurrent(attempt, revision)) return;
            awaitingFrame = false;
            window.clearTimeout(timer);
            timer = undefined;
            retryCount = 0;
            publish("running");
            stationCallbacks.current.onStationReady?.();
          },
          onError: failed,
          onExhibitPoints: exhibitRef.current ? points => onExhibitPointsRef.current?.(points) : undefined,
        });
      } catch {
        failed();
        return;
      }
      if (!stationHandle) {
        failed();
        return;
      }
      wakeStationRef.current = stationHandle?.wake ?? null;
      if (needsFrame) {
        const checkFrame = () => {
          timer = undefined;
          if (disposed || lost || !awaitingFrame || attempt !== generation) return;
          if (document.hidden || !pipelineReadyRef.current ||
              (optionsRef.current.stationScale <= 0.01 && !exhibitRef.current)) return;
          failed();
        };
        timer = window.setTimeout(checkFrame, 8000);
      }
    };
    const handleLost = (event: Event) => {
      event.preventDefault();
      if (disposed || lost) return;
      lost = true;
      cancel();
      // Keep only the canvas and its restoration listener while the driver recovers.
      releaseStationRenderer();
      publish("waiting-for-context");
      timer = window.setTimeout(() => {
        timer = undefined;
        if (disposed || !lost) return;
        disposeStation();
        publish("degraded");
      }, 15000);
    };
    const handleRestored = () => {
      if (disposed || !lost) return;
      lost = false;
      cancel();
      disposeStation();
      scheduleRetry();
    };
    onStationSettingsChange.current = () => {
      if (lost || status === "running" || status === "preparing") return;
      cancel();
      retryCount = 0;
      disposeStation();
      scheduleRetry();
    };
    queueMicrotask(start);

    const cleanup = () => {
      disposed = true;
      cancel();
      onStationSettingsChange.current = null;
      disposeStation();
      lifetimeSignal?.removeEventListener("abort", cleanup);
    };
    lifetimeSignal?.addEventListener("abort", cleanup, { once: true });
    return cleanup;
  }, [lifetimeSignal]);

  useEffect(() => {
    onStationSettingsChange.current?.();
  }, [settingsRevision?.current]);

  useEffect(() => {
    if (stationExhibitFrame) wakeStationRef.current?.();
  }, [stationExhibitFrame]);

  useEffect(() => {
    if (salvoTrigger > 0) requestSalvoRef.current?.(optionsRef.current);
  }, [salvoTrigger]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{
        position: "relative",
        width,
        height,
        overflow: "hidden",
        backgroundColor: "#000000",
        ...style,
      }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 0,
          display: "block",
          width: "100%",
          height: "100%",
        }}
      />
      <div ref={stationMountRef} style={{ display: "contents" }} />
      {children ? (
        <div
          style={{
            position: "relative",
            zIndex: 2,
            width: "100%",
            height: "100%",
          }}
        >
          {children}
        </div>
      ) : null}
      {bootActive ? (
        <CyberpunkBootIntro
          key={introReplay}
          duration={normalized.introDuration}
          logoScale={normalized.introLogoScale}
          glitchIntensity={normalized.introGlitch}
          chromaticAberration={normalized.introChromatic}
          scanlineIntensity={normalized.introScanlines}
          primaryColor={normalized.introPrimaryColor}
          accentColor={normalized.introAccentColor}
          onFirstFrame={onOpeningFrame}
          onComplete={() => {
            if (!sceneReadyRef.current) {
              bootEndRequested.current = true;
              return;
            }
            setBootActive(false);
            onBootComplete?.();
          }}
        />
      ) : null}
    </div>
  );
};

export default LunarEarthrise;
