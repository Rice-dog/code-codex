'use strict';

import { creatureClicks, paintCompanion, paintSleepMark } from './effects/pixel-companions/characters.js';

const original = [
  '........................',
  '....oo............oo....',
  '...oooo..........oodo...',
  '...owooo........ooddo...',
  '...owwooo......oodddo...',
  '...owwwoooooooooddddo...',
  '...owwwwooooooodddddo...',
  '...owwwwwwwwwwddddddo...',
  '...owwwwwwwwwwwdddddo...',
  '..oowwwwwwwwwwwwdddddo..',
  '..owwwwwwwwwwwwwwddddoo.',
  '.owwwwwwwwwwwwwwwwdddwoo',
  '.owwwwwowwwwwwwowwwwwwoo',
  '.owwwwwowwwwwwwowwwwwwoo',
  '.owwwwwwwwwwwwwwwwwwwwoo',
  '.oswwwwwwwwwwwwwwwwwwsoo',
  '..oswwwwwwwwwwwwwwwwsodo',
  '..oosswwwwwwwwwwwsssooo.',
  '...ooossssssssssssoooo..',
  '.....oooosobbossooo.....',
  '.....owwwoobbosowwwo....',
  '....wwwwwosssswwwwwo....',
  '....ossssoooooosssso....',
  '.....oooo......oooo.....',
];
const colors = { o: '#242b35', d: '#53606e', w: '#fff6e7', s: '#d9cec0', b: '#2bc4e8' };
const hangingPaws = [
  '......ooosobbosooo......',
  '.....owwoobbsoowwo......',
  '.....owwoossoowwo......',
  '.....owwoo..oowwo.......',
  '......ooo.....ooo.......',
];
const sequences = {
  blink: [['blink', 115]],
  shake: [['shakeLeft', 65], ['shakeRight', 60], ['shakeLeft', 55], ['shakeRightSoft', 55], ['shakeLeftSoft', 55]],
  glance: [['glance', 420]],
  complete: [['tailLow', 105], ['tailSide', 100], ['tailHigh', 130], ['tailSide', 100],
    ['tailLow', 110], ['tailSide', 100], ['tailHigh', 130], ['tailLow', 110]],
};
const tail = {
  tailHigh: [[19,20],[21,20],[23,19],[24,18],[25,17],[25,16]],
  tailSide: [[19,20],[21,20],[23,20],[24,19],[25,18],[26,17]],
  tailLow: [[19,20],[21,20],[23,21],[24,21],[25,20],[26,19]],
};
const closedEyes = [7, 15];
const shakeAngles = { shakeLeft: -.2, shakeRight: .2, shakeLeftSoft: -.08, shakeRightSoft: .12 };

function paint(ctx, frame, glanceOffset) {
  const held = frame === 'held';
  const offsetX = 5, offsetY = held ? 2 : 4;
  const dot = (x, y, shade) => {
    ctx.fillStyle = colors[shade];
    ctx.fillRect(offsetX + x, offsetY + y, 1, 1);
  };
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  const spine = tail[frame];
  if (spine) {
    // Keep a short rounded tail tucked behind the right paw.
    spine.forEach(([x, y], i) => {
      const [lastX, lastY] = spine[Math.max(0, i - 1)];
      for (let step = 0; step <= 2; step++) {
        const xx = Math.round(lastX + (x - lastX) * step / 2);
        const yy = Math.round(lastY + (y - lastY) * step / 2);
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) dot(xx + ox, yy + oy, 'o');
      }
    });
    spine.forEach(([x, y]) => { dot(x, y, 's'); dot(x - 1, y, 's'); });
  }

  const sleeping = frame === 'sleep';
  const headDrop = sleeping ? 2 : 0;
  const glance = frame === 'glance';
  const blink = frame === 'blink';
  const angle = shakeAngles[frame] ?? 0;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  // Inverse sampling keeps the diagonals sharp and does not leave holes.
  const pad = angle ? 4 : 0;
  for (let y = -pad; y < 24 + pad; y++) for (let x = -pad; x < 24 + pad; x++) {
    // The head rocks around its neck while the paws stay planted.
    const shaking = angle && y < 19;
    const fromX = shaking ? Math.round((x - 12) * cos + (y - 16) * sin + 12) : x;
    const loweredHead = sleeping && y < 19 + headDrop;
    const fromY = shaking ? Math.min(18, Math.round(-(x - 12) * sin + (y - 16) * cos + 16))
      : loweredHead ? y - headDrop : y;
    let shade = (held && y >= 19 ? hangingPaws[y - 19] : original[fromY])?.[fromX];
    if (loweredHead && y >= 19 && (!shade || shade === '.')) shade = original[y][x];
    if (!shade || shade === '.') continue;
    if ((blink || sleeping || glance) && closedEyes.some(eye => Math.abs(fromX - eye) <= 2)
        && (fromY === 12 || fromY === 13)) shade = 'w';
    dot(x, y, shade);
  }
  if (held) {
    for (const x of closedEyes) {
      dot(x, 11, 'o'); dot(x - 1, 12, 'o'); dot(x + 1, 12, 'o'); dot(x, 13, 'o');
    }
    dot(11, 15, 'o'); dot(12, 15, 'o'); dot(11, 16, 'o'); dot(12, 16, 's');
  } else if (sleeping) {
    for (const x of closedEyes) {
      dot(x - 2, 12 + headDrop, 'o'); dot(x - 1, 13 + headDrop, 'o'); dot(x, 13 + headDrop, 'o');
      dot(x + 1, 13 + headDrop, 'o'); dot(x + 2, 12 + headDrop, 'o');
    }
    paintSleepMark(ctx);
  } else if (blink) {
    for (const x of closedEyes) for (let dx = -1; dx <= 1; dx++) dot(x + dx, 13, 'o');
  } else if (glance) {
    for (const x of closedEyes) {
      dot(x + glanceOffset, 11, 'o');
      dot(x + glanceOffset, 12, 'o');
    }
  }
}

function mount(anchor, options = {}) {
  const ownerDocument = anchor.ownerDocument;
  const view = ownerDocument.defaultView;
  const host = ownerDocument.createElement('span');
  host.dataset.whiteCatCompanion = '';
  const character = options.character ?? 'cat';
  host.dataset.pixelCompanion = character;
  if (options.dock) host.dataset.inDock = '';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>
    :host{--cat-size:48px;position:absolute;right:20px;bottom:100%;display:block;pointer-events:none;inline-size:var(--cat-size);block-size:var(--cat-size);z-index:1}
    :host([data-pixel-companion="cat"]){--cat-size:38px}
    :host([data-in-dock]){position:relative;inset:auto;flex:none}
    :host([data-moved]){right:auto;z-index:2}
    button{pointer-events:none;position:relative;appearance:none;background:transparent;border:0;padding:0;display:block;width:100%;height:100%;cursor:grab;touch-action:none}
    button:focus-visible{outline:2px solid #2bc4e8;outline-offset:2px;border-radius:7px}
    button::before{content:'';position:absolute;inset:0;pointer-events:auto}
    :host([data-grabbed]) button{cursor:grabbing}
    canvas{position:absolute;left:calc(var(--cat-size) * -5 / 24);top:calc(var(--cat-size) / -6);width:calc(var(--cat-size) * 5 / 3);height:calc(var(--cat-size) * 4 / 3);image-rendering:pixelated;pointer-events:none}
  </style><button type="button"><canvas width="40" height="32" aria-hidden="true"></canvas></button>`;
  const button = shadow.querySelector('button');
  button.setAttribute('aria-label', options.label ?? '白猫伙伴，点击甩头，悬停抬眼，长按拖动');
  const context = shadow.querySelector('canvas').getContext('2d');
  const visibility = view.matchMedia('(prefers-reduced-motion: reduce)');
  const lifetime = new view.AbortController();
  const listenerOptions = { signal: lifetime.signal };
  const blinkDelay = options.blinkDelay ?? 4000;
  const sleepDelay = options.sleepDelay ?? 45000;
  const gestureDelay = options.gestureDelay ?? 500;
  let state = 'rest';
  let animation, nextBlink, sleep, press, hover;
  let pointer, position, pointerSession;
  let consumed = false;
  let glanceOffset = 0;

  function draw(frame) {
    host.dataset.frame = frame;
    if (character === 'cat') paint(context, frame, glanceOffset);
    else paintCompanion(context, character, frame, glanceOffset);
  }

  function setState(next) {
    state = next;
    host.dataset.state = next;
    options.onStateChange?.(next);
  }

  function scheduleRest() {
    clearTimeout(nextBlink);
    if (!ownerDocument.hidden && !visibility.matches && state === 'rest') {
      nextBlink = setTimeout(() => play('blink'), blinkDelay);
    }
  }

  function play(next) {
    if (lifetime.signal.aborted || ownerDocument.hidden) return;
    if (pointer?.armed && next !== 'held') {
      if (next === 'complete') pointer.completed = true;
      return;
    }
    clearTimeout(animation);
    clearTimeout(nextBlink);
    setState(next);
    if (next === 'sleep' || next === 'held') {
      clearTimeout(sleep);
      draw(next);
      return;
    }
    if (next === 'rest') {
      draw('rest');
      scheduleRest();
      return;
    }
    const sequence = next === 'shake' && character !== 'cat'
      ? creatureClicks[character === 'claude' ? 'crab' : 'whale'] : sequences[next];
    function step(index) {
      const item = sequence[index];
      if (!item) { play('rest'); return; }
      draw(item[0]);
      animation = setTimeout(() => step(visibility.matches ? sequence.length : index + 1),
        visibility.matches ? 480 : item[1]);
    }
    step(0);
  }

  function activity() {
    if (lifetime.signal.aborted || ownerDocument.hidden || pointer?.armed) return;
    if (state === 'sleep') play('rest');
    clearTimeout(sleep);
    sleep = setTimeout(() => play('sleep'), sleepDelay);
  }

  function place(x) {
    position = Math.max(0, Math.min(x, anchor.clientWidth - host.offsetWidth));
    host.style.left = `${position}px`;
  }

  const resizeObserver = new view.ResizeObserver(() => place(position));

  function startMoving() {
    host.removeAttribute('data-in-dock');
    host.dataset.moved = '';
    if (host.parentElement !== anchor) {
      if (typeof anchor.moveBefore === 'function') anchor.moveBefore(host, null);
      else anchor.append(host);
      button.setPointerCapture(pointer.id);
    }
    resizeObserver.observe(anchor);
  }

  function clearPress() {
    clearTimeout(press);
    pointerSession?.abort();
    pointerSession = undefined;
    const released = pointer;
    pointer = undefined;
    delete host.dataset.grabbed;
    if (released?.armed) {
      play(released.completed ? 'complete' : 'rest');
      activity();
    }
  }

  function move(event) {
    if (!pointer?.armed || event.pointerId !== pointer.id || event.clientX === pointer.x) return;
    pointer.x = event.clientX;
    if (position === undefined) startMoving();
    place(event.clientX - anchor.getBoundingClientRect().left - pointer.offsetX);
  }

  function end(event) {
    if (event.pointerId === pointer?.id) clearPress();
  }

  button.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse' || event.buttons || pointer) return;
    const rect = host.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    activity();
    hover = setTimeout(() => {
      if (state !== 'rest' && state !== 'blink') return;
      glanceOffset = ratio < .35 ? -1 : ratio > .65 ? 1 : 0;
      activity();
      play('glance');
    }, gestureDelay);
  }, listenerOptions);
  button.addEventListener('pointerleave', () => clearTimeout(hover), listenerOptions);
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer) return;
    clearTimeout(hover);
    const rect = host.getBoundingClientRect();
    pointer = { id: event.pointerId, x: event.clientX, offsetX: event.clientX - rect.left, armed: false };
    consumed = false;
    button.setPointerCapture(pointer.id);
    pointerSession = new view.AbortController();
    const capture = { capture: true, signal: pointerSession.signal };
    ownerDocument.addEventListener('pointermove', move, capture);
    ownerDocument.addEventListener('pointerup', end, capture);
    ownerDocument.addEventListener('pointercancel', end, capture);
    activity();
    press = setTimeout(() => {
      pointer.armed = consumed = true;
      host.dataset.grabbed = '';
      play('held');
    }, gestureDelay);
  }, listenerOptions);
  button.addEventListener('click', event => {
    if (!consumed || event.detail === 0) {
      activity();
      play('shake');
    }
    consumed = false;
  }, listenerOptions);

  function syncVisibility() {
    clearTimeout(animation);
    clearTimeout(nextBlink);
    clearTimeout(sleep);
    clearTimeout(hover);
    clearPress();
    if (ownerDocument.hidden) return;
    if (state !== 'sleep') {
      play('rest');
      activity();
    }
  }
  ownerDocument.addEventListener('visibilitychange', syncVisibility, listenerOptions);
  visibility.addEventListener('change', syncVisibility, listenerOptions);

  (options.dock ?? anchor).append(host);
  play('rest');
  activity();
  function dispose() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    clearTimeout(animation);
    clearTimeout(nextBlink);
    clearTimeout(sleep);
    clearTimeout(hover);
    clearPress();
    resizeObserver.disconnect();
    host.remove();
  }
  return { play, activity, dispose };
}

function preview(canvas, character) {
  const ctx = canvas.getContext('2d');
  if (character === 'cat') paint(ctx, 'rest', 0);
  else paintCompanion(ctx, character, 'rest', 0);
}

export { mount, preview };
