import {DEFAULTS, LUNAR_EARTHRISE_ID, RANGES} from '../../effects/lunar-earthrise/model';
import {SECTIONS} from '../../effects/lunar-earthrise/controls';
import {ParameterSettingsController, parameterCardMarkup, parameterPanelMarkup, type ParameterPanelConfig, type ParameterSettingsPorts} from './parameter-panel';
import {getLocale} from '../../i18n';

const extras: Record<string, ReadonlyArray<readonly [string, string, string]>> = {
  '01': [['landTintColor', 'Continent tone', '大陆地貌基调']],
  '03': [['atmosphereColor', 'Atmosphere color', '大气散射色相']],
  '06': [['cursorPrimaryColor', 'Primary glitch', '主故障电光色'], ['cursorSecondaryColor', 'Accent pulse', '副故障脉冲色']],
  '07': [['missileColor', 'Plume color', '导弹尾焰电离色'], ['missileImpactColor', 'Impact color', '陆地爆心火光色']],
  '08': [['introPrimaryColor', 'Title color', '主字标颜色'], ['introAccentColor', 'Accent color', '副标与立体边']],
};
const labels: ParameterPanelConfig['labels'] = {};
const formats = new Map<string, (value: number) => string>();
const groups: ParameterPanelConfig['groups'] = SECTIONS.map(section => {
  const keys = section.sliders.map(({key, en, zh, format}) => {
    labels[key] = [en, zh];
    if (format) formats.set(key, format);
    return String(key);
  });
  for (const [key, en, zh] of extras[section.code] ?? []) {
    labels[key] = [en, zh];
    keys.push(key);
  }
  if (section.code === '05') {
    labels.paused = ['Pause animation', '暂停动画'];
    keys.push('paused');
  }
  return [section.en, section.zh, keys];
});
const config: ParameterPanelConfig = {
  id: LUNAR_EARTHRISE_ID, slug: 'lunar-earthrise', prefix: 'earthrise',
  nameEn: 'Lunar Earthrise Background', nameZh: '月海地出',
  defaults: DEFAULTS, ranges: RANGES, groups, labels,
  formatValue: (key, value) => formats.get(key)?.(value) ?? value.toFixed(2),
};

const actions = [
  ['intro', 'Replay intro', '重播启动动画'],
  ['reset', 'Reset all parameters', '重置全部参数'],
] as const;
const actionRow = '<footer class="lunar-earthrise-actions">' + actions.map(([id, en]) =>
  `<button type="button" class="particle-library-clear" data-earthrise-action="${id}">${en}</button>`).join('') + '</footer>';

export const lunarEarthriseCardMarkup = () => parameterCardMarkup(config);
export const lunarEarthrisePanelMarkup = () => parameterPanelMarkup(config).replace('</section>', actionRow + '</section>');

interface LunarSettingsPorts extends ParameterSettingsPorts {
  readonly runtime: ParameterSettingsPorts['runtime'] & {replay(): void; reset(): void};
}

export class LunarEarthriseSettingsController extends ParameterSettingsController {
  readonly #panel: HTMLElement;
  #input: AbortController | undefined;

  constructor(private readonly lunar: LunarSettingsPorts) {
    super(lunar, config);
    this.#panel = lunar.shadow.querySelector('.lunar-earthrise-panel')!;
  }

  override start(): void {
    super.start();
    this.#input = new AbortController();
    this.#panel.addEventListener('click', event => {
      const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-earthrise-action]');
      if (!button) return;
      const action = button.dataset.earthriseAction;
      if (action === 'reset') this.lunar.runtime.reset();
      if (action === 'intro') {
        this.close(true);
        this.lunar.runtime.replay();
      }
    }, {signal: this.#input.signal});
  }

  override stop(): void {
    super.stop();
    this.#input?.abort();
    this.#input = undefined;
  }

  override render(): void {
    super.render();
    for (const [id, en, zh] of actions) {
      const button = this.#panel.querySelector<HTMLButtonElement>(`[data-earthrise-action="${id}"]`)!;
      button.textContent = getLocale() === 'zh-CN' ? zh : en;
      button.disabled = this.lunar.runtime.pending || (id !== 'reset' && !this.lunar.runtime.enabled);
    }
  }
}
