const AVATARS_KEY = 'code-codex:account-avatars:v1';
export const HIDE_COMPOSER_EMAIL_KEY = 'code-codex:account-hide-composer-email:v1';
export const accountAvatarDefaultFill = '#ffffff';
export const accountAvatarDefaultRim = '#dceaff';

export interface AccountAvatar {
  initial?: string;
  ink?: string;
  fill?: string;
  rim?: string;
  breathe?: boolean;
  rainbow?: boolean;
}

export const accountAvatarEffectsCss = `
:is(.accounts-avatar,.account-avatar):is([data-avatar-breathe],[data-avatar-rainbow]){position:relative;box-shadow:none}
:is(.accounts-avatar,.account-avatar)>.account-avatar-ring{
  display:block;position:absolute;inset:-1px;pointer-events:none;
  mask:radial-gradient(circle closest-side,transparent calc(100% - 1.5px),#000 calc(100% - 1px),#000 calc(100% - .5px),transparent 100%);
}
.account-avatar-ring::before{
  content:"";position:absolute;inset:0;
  background:var(--account-avatar-rim,var(--account-avatar-default-rim,#7389c4));
}
[data-avatar-breathe]>.account-avatar-ring::before{animation:account-avatar-breathe 3.6s ease-in-out infinite alternate}
[data-avatar-rainbow]>.account-avatar-ring::before{background:conic-gradient(in oklch longer hue,oklch(72% .15 22),oklch(72% .15 22));animation:account-avatar-color-cycle 10s linear infinite}
[data-avatar-breathe][data-avatar-rainbow]>.account-avatar-ring::before{animation:account-avatar-breathe 3.6s ease-in-out infinite alternate,account-avatar-color-cycle 10s linear infinite}
@keyframes account-avatar-breathe{from{opacity:1}to{opacity:.66}}
@keyframes account-avatar-color-cycle{from{filter:hue-rotate(0deg)}to{filter:hue-rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.account-avatar-ring::before{animation:none!important}}
`;

export function accountAvatarKey(id: string, email?: string | null): string {
  return email ? `email:${email.trim().toLowerCase()}` : `connection:${id}`;
}

export function readAccountAvatars(): Record<string, AccountAvatar> {
  try { return JSON.parse(localStorage.getItem(AVATARS_KEY) ?? '{}') ?? {}; }
  catch { return {}; }
}

export function saveAccountAvatar(key: string, avatar: AccountAvatar): void {
  const avatars = readAccountAvatars();
  avatars[key] = avatar;
  localStorage.setItem(AVATARS_KEY, JSON.stringify(avatars));
}

export function accountInitial(label: string): string {
  return [...label.trim()][0]?.toUpperCase() ?? '•';
}

export function paintAccountAvatar(node: HTMLElement, label: string, primary: boolean, avatar?: AccountAvatar): void {
  const initial = avatar?.initial || accountInitial(label);
  if (node.firstChild instanceof Text) {
    if (node.firstChild.data !== initial) node.firstChild.data = initial;
  } else node.prepend(document.createTextNode(initial));
  node.toggleAttribute('data-primary-avatar', primary);
  node.toggleAttribute('data-avatar-breathe', avatar?.breathe === true);
  node.toggleAttribute('data-avatar-rainbow', avatar?.rainbow === true);
  const ring = node.lastElementChild;
  if (avatar?.breathe || avatar?.rainbow) {
    if (!ring) {
      const element = document.createElement('span');
      element.className = 'account-avatar-ring';
      element.setAttribute('aria-hidden', 'true');
      node.append(element);
    }
  } else ring?.remove();
  for (const field of ['ink', 'fill', 'rim'] as const) {
    const color = avatar?.[field];
    const property = `--account-avatar-${field}`;
    if (color && /^#[\da-f]{6}$/i.test(color)) node.style.setProperty(property, color);
    else node.style.removeProperty(property);
  }
}
