type Hsv = { hue: number; saturation: number; value: number };
const clamp = (n: number) => Math.max(0, Math.min(1, n));

function rgbChannels(css: string): [number, number, number, number] {
  const [r = 0, g = 0, b = 0, alpha = 1] = (css.match(/[\d.]+/g) ?? []).map(Number);
  const scale = css.startsWith('color(srgb ') ? 1 : 255;
  return [r / scale, g / scale, b / scale, alpha];
}

function fromSwatch(color: string, backdrop: string): Hsv {
  const [red, green, blue, alpha] = rgbChannels(color);
  const [baseRed, baseGreen, baseBlue] = rgbChannels(backdrop);
  const r = red * alpha + baseRed * (1 - alpha);
  const g = green * alpha + baseGreen * (1 - alpha);
  const b = blue * alpha + baseBlue * (1 - alpha);
  const value = Math.max(r, g, b), delta = value - Math.min(r, g, b);
  const sector = !delta ? 0 : r === value ? (g - b) / delta : g === value ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return { hue: (sector / 6 + 1) % 1, saturation: value ? delta / value : 0, value };
}

function toHex({ hue, saturation, value }: Hsv): string {
  const channels = [5, 3, 1].map(offset => {
    const k = (offset + hue * 6) % 6;
    const channel = value * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1)));
    return Math.round(channel * 255).toString(16).padStart(2, '0');
  });
  return '#' + channels.join('');
}

export function connectAvatarColorWheel(panel: HTMLElement, change: (hex: string) => void, signal: AbortSignal) {
  const wheel = panel.querySelector<HTMLButtonElement>('.accounts-avatar-wheel')!;
  const brightness = panel.querySelector<HTMLInputElement>('[name=brightness]')!;
  let color: Hsv = { hue: 0, saturation: 0, value: 1 };
  const render = () => {
    const angle = color.hue * 2 * Math.PI;
    wheel.style.setProperty('--wheel-x', `${50 + Math.sin(angle) * color.saturation * 50}%`);
    wheel.style.setProperty('--wheel-y', `${50 - Math.cos(angle) * color.saturation * 50}%`);
    brightness.value = String(Math.round(color.value * 255));
  };
  const update = () => { render(); change(toHex(color)); };
  const touch = (event: PointerEvent) => {
    const box = wheel.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    color.saturation = clamp(2 * Math.hypot(x, y) / box.width);
    if (x || y) color.hue = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
    update();
  };
  wheel.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    wheel.setPointerCapture(event.pointerId);
    touch(event);
  }, { signal });
  wheel.addEventListener('pointermove', event => {
    if (wheel.hasPointerCapture(event.pointerId)) touch(event);
  }, { signal });
  wheel.addEventListener('keydown', event => {
    const step = event.shiftKey ? 0.08 : 0.015;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      color.hue = (color.hue + (event.key === 'ArrowRight' ? step : -step) + 1) % 1;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      color.saturation = clamp(color.saturation + (event.key === 'ArrowUp' ? step : -step));
    } else return;
    event.preventDefault();
    update();
  }, { signal });
  brightness.addEventListener('input', () => {
    color.value = brightness.valueAsNumber / 255;
    update();
  }, { signal });
  return (swatch: HTMLElement) => {
    color = fromSwatch(getComputedStyle(swatch).backgroundColor, getComputedStyle(panel).backgroundColor);
    render();
  };
}
