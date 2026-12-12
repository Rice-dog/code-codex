import catalog from './effects/pixel-companions/catalog.json';
import sprites from './effects/pixel-companions/sprites.generated.json';

function drawPose(context, sprite, frame) {
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  for (const [start, width, shade] of sprite.frames[frame]) {
    context.fillStyle = sprite.palette[shade];
    context.fillRect(start % 40, Math.floor(start / 40), width, 1);
  }
}

function mount(anchor, options = {}) {
  const ownerDocument = anchor.ownerDocument;
  const view = ownerDocument.defaultView;
  const host = ownerDocument.createElement('span');
  host.dataset.whiteCatCompanion = '';
  const character = options.character ?? catalog.default;
  const sprite = sprites[character];
  host.style.setProperty('--cat-size', `${catalog.characters[character].size}px`);
  host.dataset.pixelCompanion = character;
  if (options.dock) host.dataset.inDock = '';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>
    :host{position:absolute;right:20px;bottom:100%;display:block;pointer-events:none;inline-size:var(--cat-size);block-size:var(--cat-size);z-index:1}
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
  const canvas = shadow.querySelector('canvas');
  const context = canvas.getContext('2d');
  const visibility = view.matchMedia('(prefers-reduced-motion: reduce)');
  const lifetime = new view.AbortController();
  const listenerOptions = { signal: lifetime.signal };
  const blinkDelay = options.blinkDelay ?? 4000;
  const awakeDelay = options.awakeDelay ?? (() => 7500 + Math.random() * 10500);
  const sleepDelay = options.sleepDelay ?? 45000;
  const gestureDelay = options.gestureDelay ?? 500;
  let state = 'rest';
  let animation, nextBlink, sleep, press, hover;
  let working = false, nextAwakeAt = 0;
  let pointer, position, pointerSession;
  let consumed = false;
  let hoverAction = 'hover';
  let frameOffset = 0;

  function draw(frame, offset = 0) {
    host.dataset.frame = state === 'glance' ? 'glance' : frame;
    if (offset !== frameOffset) {
      canvas.style.translate = offset ? `0 calc(var(--cat-size) * ${offset} / 24)` : '';
      frameOffset = offset;
    }
    drawPose(context, sprite, frame);
  }

  function setState(next) {
    state = next;
    host.dataset.state = next;
    options.onStateChange?.(next);
  }

  function scheduleRest() {
    clearTimeout(nextBlink);
    if (!ownerDocument.hidden && !visibility.matches && state === 'rest') {
      if (!nextAwakeAt && sprite.actions.awake) nextAwakeAt = view.performance.now() + awakeDelay();
      const untilAwake = nextAwakeAt && !pointer && !hover ? Math.max(0, nextAwakeAt - view.performance.now()) : Infinity;
      nextBlink = setTimeout(() => {
        if (untilAwake <= blinkDelay && !pointer && !hover) {
          nextAwakeAt = 0;
          play('awake');
        } else {
          play('blink');
        }
      }, Math.min(blinkDelay, untilAwake));
    }
  }

  function play(next) {
    if (lifetime.signal.aborted || ownerDocument.hidden || (next === 'sleep' && working)) return;
    if (pointer?.armed && next !== 'held') {
      if (next === 'complete') pointer.completed = true;
      return;
    }
    clearTimeout(animation);
    clearTimeout(nextBlink);
    setState(next);
    const loop = next === 'held' || next === 'sleep';
    if (loop) clearTimeout(sleep);
    if (next === 'rest') {
      draw(sprite.actions.rest[0][0]);
      scheduleRest();
      return;
    }
    const action = next === 'shake' ? 'click' : next === 'glance' ? hoverAction : next;
    const sequence = sprite.actions[action];
    const reduced = visibility.matches;
    if (loop && (reduced || sequence[0].length === 1)) {
      draw(sequence[0][0]);
      return;
    }
    const reducedDuration = reduced && next === 'complete'
      ? sequence.reduce((total, [, duration]) => total + duration, 0) : 480;
    function step(index) {
      const item = sequence[index];
      if (!item) { play('rest'); return; }
      const [frame, duration, offset] = item;
      draw(frame, reduced ? 0 : offset);
      const following = reduced ? sequence.length : loop ? (index + 1) % sequence.length : index + 1;
      animation = setTimeout(() => step(following), reduced ? reducedDuration : duration);
    }
    step(0);
  }

  function activity() {
    if (lifetime.signal.aborted || ownerDocument.hidden || pointer?.armed) return;
    if (state === 'sleep') play('rest');
    clearTimeout(sleep);
    if (!working) sleep = setTimeout(() => play('sleep'), sleepDelay);
  }

  function setWorking(active) {
    if (working === active) return;
    working = active;
    clearTimeout(sleep);
    if (active && state === 'sleep') play('rest');
    if (!active) activity();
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
      hover = undefined;
      if (state !== 'rest' && state !== 'blink') return;
      hoverAction = ratio < .35 && sprite.actions.hoverLeft ? 'hoverLeft'
        : ratio > .65 && sprite.actions.hoverRight ? 'hoverRight' : 'hover';
      activity();
      play('glance');
    }, gestureDelay);
  }, listenerOptions);
  function cancelHover() { clearTimeout(hover); hover = undefined; }
  button.addEventListener('pointerleave', cancelHover, listenerOptions);
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer) return;
    cancelHover();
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
    cancelHover();
    clearPress();
    if (ownerDocument.hidden) return;
    if (state === 'sleep' && !working) play('sleep');
    else {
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
  return { play, activity, setWorking, dispose };
}

function preview(canvas, character) {
  const ctx = canvas.getContext('2d');
  const sprite = sprites[character];
  drawPose(ctx, sprite, sprite.actions.rest[0][0]);
}

export { mount, preview };
