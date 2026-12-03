import type {NumericOptionKey} from '../../../plugins/appearance/lunar-earthrise/original/components/ui/options.mjs';

interface SliderMeta {
  key: NumericOptionKey;
  zh: string;
  en: string;
  format?: (val: number) => string;
}

interface SectionGroup {
  code: string;
  zh: string;
  en: string;
  sliders: ReadonlyArray<SliderMeta>;
}

export const SECTIONS: ReadonlyArray<SectionGroup> = [
  {
    code: "01",
    zh: "地球与云系",
    en: "Planet & Clouds",
    sliders: [
      { key: "earthScale", zh: "地球视直径", en: "Earth scale", format: (v) => `${v.toFixed(2)}×` },
      { key: "earthOffsetY", zh: "地球垂直偏移", en: "Vertical offset", format: (v) => v.toFixed(3) },
      { key: "rotationSpeed", zh: "自转与云流速度", en: "Rotation speed", format: (v) => v.toFixed(2) },
      { key: "cloudDensity", zh: "气旋云层浓度", en: "Cloud density", format: (v) => v.toFixed(2) },
      { key: "continentWarmth", zh: "大陆旱润地貌比", en: "Continent aridity", format: (v) => v.toFixed(2) },
    ],
  },
  {
    code: "02",
    zh: "水晶宫空间站",
    en: "Crystal Palace (L1)",
    sliders: [
      {
        key: "stationScale",
        zh: "空间站尺寸 (0隐藏)",
        en: "Station scale",
        format: (v) => (v <= 0.01 ? "OFF" : `${v.toFixed(2)}×`),
      },
      {
        key: "stationOrbitSpeed",
        zh: "绕月公转速度",
        en: "Lunar orbit speed",
        format: (v) => (v <= 0.005 ? "静止" : `${v.toFixed(2)}×`),
      },
      { key: "stationOffsetX", zh: "轨道相位偏移", en: "Orbit phase", format: (v) => v.toFixed(3) },
      { key: "stationOffsetY", zh: "绕月轨道高度", en: "Orbit altitude", format: (v) => v.toFixed(3) },
      { key: "stationTilt", zh: "空间站平面倾角", en: "Screen-plane tilt", format: (v) => `${Math.round(v)}°` },
      { key: "stationPitch", zh: "空间站俯仰转角", en: "Forward/back pitch", format: (v) => `${Math.round(v)}°` },
      { key: "stationGlow", zh: "全息霓虹与信标", en: "Neon & beacons", format: (v) => v.toFixed(2) },
    ],
  },
  {
    code: "03",
    zh: "大气与耀斑",
    en: "Atmosphere & Glint",
    sliders: [
      { key: "atmosphereIntensity", zh: "大气边缘辉度", en: "Limb intensity", format: (v) => v.toFixed(2) },
      { key: "atmosphereThickness", zh: "大气散射厚度", en: "Limb thickness", format: (v) => v.toFixed(2) },
      { key: "glintIntensity", zh: "海面太阳耀斑", en: "Ocean sun glint", format: (v) => v.toFixed(2) },
      { key: "sunElevation", zh: "太阳俯仰角", en: "Solar elevation", format: (v) => v.toFixed(2) },
    ],
  },
  {
    code: "04",
    zh: "月表岩层",
    en: "Lunar Horizon",
    sliders: [
      { key: "horizonHeight", zh: "月平线高度", en: "Horizon height", format: (v) => `${(v * 100).toFixed(1)}%` },
      { key: "rockDensity", zh: "月岩碎石密度", en: "Boulder density", format: (v) => v.toFixed(2) },
      { key: "rockSharpness", zh: "岩石断面锐度", en: "Facet sharpness", format: (v) => v.toFixed(2) },
      { key: "horizonRimGlow", zh: "月平线逆光溢光", en: "Horizon rim glow", format: (v) => v.toFixed(2) },
      { key: "earthshine", zh: "月面地照辉度", en: "Earthshine", format: (v) => v.toFixed(2) },
    ],
  },
  {
    code: "05",
    zh: "镜头光学",
    en: "Camera Optics",
    sliders: [
      { key: "sceneBrightness", zh: "总体亮度", en: "Overall brightness", format: (v) => `${Math.round(v * 100)}%` },
      { key: "bloomStrength", zh: "光学辉光强度", en: "Optical bloom", format: (v) => v.toFixed(2) },
      { key: "filmGrain", zh: "胶片颗粒质感", en: "35mm film grain", format: (v) => v.toFixed(2) },
      { key: "dpr", zh: "超采样分辨率上限", en: "Max render DPR", format: (v) => `${v.toFixed(2)}×` },
    ],
  },
  {
    code: "06",
    zh: "鼠标赛博故障",
    en: "Cursor Cyber Glitch",
    sliders: [
      { key: "parallaxStrength", zh: "鼠标视差", en: "Pointer parallax", format: (v) => v.toFixed(2) },
      {
        key: "cursorGlitch",
        zh: "故障总强度 (0关闭)",
        en: "Master glitch",
        format: (v) => (v <= 0.01 ? "OFF" : `${v.toFixed(2)}×`),
      },
      { key: "cursorRadius", zh: "轨迹宽度范围", en: "Trail width", format: (v) => `${v.toFixed(2)}×` },
      { key: "cursorTrailDecay", zh: "轨迹残留时长", en: "Trail linger", format: (v) => `${v.toFixed(2)}s` },
      { key: "cursorSlice", zh: "横向切片撕裂", en: "Scanline tear", format: (v) => `${v.toFixed(2)}×` },
      { key: "cursorChromatic", zh: "双色散分离度", en: "Chromatic split", format: (v) => `${v.toFixed(2)}×` },
      { key: "cursorStrobe", zh: "电子频闪速率", en: "Strobe rate", format: (v) => `${Math.round(v)} Hz` },
      {
        key: "cursorClickPulse",
        zh: "左键爆发增强",
        en: "Left-click burst",
        format: (v) => (v <= 0.01 ? "OFF" : `${v.toFixed(2)}×`),
      },
    ],
  },
  {
    code: "07",
    zh: "洲际导弹打击",
    en: "ICBM Ballistic Strikes",
    sliders: [
      {
        key: "missileRate",
        zh: "自动发射频率 (0关闭)",
        en: "Launch cadence",
        format: (v) => (v <= 0.01 ? "OFF" : `${v.toFixed(2)}×`),
      },
      {
        key: "missileSalvo",
        zh: "同屏波次上限",
        en: "Max salvo count",
        format: (v) => `${Math.round(v)}`,
      },
      {
        key: "missileScale",
        zh: "导弹模型尺寸",
        en: "ICBM 3D scale",
        format: (v) => `${v.toFixed(2)}×`,
      },
      {
        key: "missileOriginMix",
        zh: "跨边缘来袭占比",
        en: "Over-horizon mix",
        format: (v) =>
          v <= 0.02 ? "仅陆基" : v >= 0.98 ? "仅边缘" : `${Math.round(v * 100)}%`,
      },
      { key: "missileSpeed", zh: "弹道飞行速度", en: "Ballistic speed", format: (v) => `${v.toFixed(2)}×` },
      { key: "missileArc", zh: "亚轨道弹道拱高", en: "Apogee altitude", format: (v) => `${v.toFixed(2)}×` },
      { key: "missileTrail", zh: "助推羽流与再入辉度", en: "Plume & re-entry", format: (v) => `${v.toFixed(2)}×` },
      { key: "missileImpact", zh: "命中双闪与激波强度", en: "Impact yield", format: (v) => `${v.toFixed(2)}×` },
    ],
  },
  {
    code: "08",
    zh: "开场动画",
    en: "Opening Animation",
    sliders: [
      { key: "introDuration", zh: "开场时长", en: "Duration", format: (v) => `${v.toFixed(1)}s` },
      { key: "introLogoScale", zh: "字标尺寸", en: "Logo scale", format: (v) => `${v.toFixed(2)}×` },
      { key: "introGlitch", zh: "切片故障强度", en: "Slice glitch", format: (v) => v.toFixed(2) },
      { key: "introChromatic", zh: "双色散分离度", en: "RGB split", format: (v) => v.toFixed(2) },
      { key: "introScanlines", zh: "扫描线与HUD", en: "CRT & HUD", format: (v) => v.toFixed(2) },
    ],
  },
];

