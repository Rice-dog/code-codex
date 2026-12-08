import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { delay, launchFixture } from './browser-fixture.mjs';

const plugins = resolve('packages/explorer-ui/dist/plugins');
const id = 'white-cat-companion';
const descriptor = JSON.parse(readFileSync(resolve(plugins, 'catalog.json'))).find(entry => entry.id === id);
assert.equal(descriptor.category, 'developer-tools');
const script = readFileSync(resolve(plugins, descriptor.category, id, descriptor.asset));
assert.equal(script.length, descriptor.size);
assert.equal(createHash('sha256').update(script).digest('hex'), descriptor.sha256);

const fixture = await launchFixture('about:blank');
const select = "document.querySelector('[data-white-cat-companion]')";
const evaluate = expression => fixture.evaluate(expression);
const wait = expression => evaluate(`new Promise((resolve,reject)=>{
  const detector=new MutationObserver(check);
  const timeout=setTimeout(()=>{detector.disconnect();reject(new Error('No expected pet state: '+JSON.stringify(window.trace)));},4500);
  function check(){if(${expression}){clearTimeout(timeout);detector.disconnect();resolve(true)}}
  detector.observe(${select},{attributes:true});
  check();
})`);
const event = (type, x, y, buttons = 0) => fixture.command('Input.dispatchMouseEvent', {
  type, x, y, buttons, ...(type === 'mouseMoved' ? {} : {button:'left', clickCount:1}),
});
const pose = () => evaluate(`(${select}).shadowRoot.querySelector('canvas').toDataURL()`);
const pixels = () => evaluate(`Array.from((${select}).shadowRoot.querySelector('canvas').getContext('2d').getImageData(0,0,40,32).data)`);
const pixelArea = (top,height) => evaluate(`Array.from((${select}).shadowRoot.querySelector('canvas')
  .getContext('2d').getImageData(5,${top},24,${height}).data)`);
const headOutline = async top => (await pixelArea(top,17)).filter((_,index)=>index%4===3);
const stills = {};

try {
  const at = await evaluate(`(() => {
    document.body.innerHTML = '<main style="position:absolute;left:40px;right:80px;top:20px;bottom:30px;overflow:hidden"><div id="anchor" style="position:absolute;top:400px;left:200px;width:500px;height:100px"><textarea style="width:100%;height:50px"></textarea><button style="position:absolute;bottom:0;right:0">Send</button></div></main>';
    ${script}
    const { mount } = window[Symbol.for('code-codex:plugin-modules:v1')].get('${id}').exports;
    window.catStates = new Set();
    window.cat = mount(document.querySelector('#anchor'), {
      area:document.querySelector('main'), blinkDelay:80, sleepDelay:1750, gestureDelay:100,
      onStateChange: state => window.catStates.add(state),
    });
    const pet = ${select};
    window.trace=[];
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','gotpointercapture','lostpointercapture','dragstart']) {
      window.addEventListener(type,e=>trace.push([e.type,e.pointerId,e.buttons,e.clientX,e.clientY,e.target.tagName,e.target===pet]),true);
    }
    const box = pet.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const button = document.querySelector('#anchor > button').getBoundingClientRect();
    return {x, y: box.y + box.height / 2, below: document.elementFromPoint(x, box.bottom - 2)?.tagName,
      send: document.elementFromPoint(button.x + 4,button.y + 4)?.textContent, overhang: box.bottom - 420,
      boxX:box.x, boxY:box.y, resolution:box.width / 2};
  })()`);
  assert.equal(at.resolution, 24);
  assert.equal(at.overhang, 8);
  assert.equal(at.below, 'TEXTAREA');
  assert.equal(at.send, 'Send');
  const rest = stills.rest = await pose();
  const restingPixels = await pixels();
  const restingHead = await headOutline(4);
  const restingPaws = await pixelArea(25,3);
  await event('mouseMoved', at.x, at.y);
  await event('mouseMoved', 10, 10);
  await delay(125);
  assert.equal(await evaluate("catStates.has('glance')"), false);
  await event('mouseMoved', at.x + 11, at.y);
  await wait(`(${select}).dataset.state==='glance'`);
  stills.glance = await pose();
  const shiftedEyes = await pixels();
  const changedPixels = [];
  for(let i=0;i<restingPixels.length;i+=4) {
    if(restingPixels.slice(i,i+4).some((value,channel)=>value!==shiftedEyes[i+channel])) {
      changedPixels.push({x:i/4%40,y:Math.floor(i/160)});
    }
  }
  assert.equal(changedPixels.length,8);
  assert.ok(changedPixels.every(({x,y}) => (x===12||x===13||x===20||x===21)&&y>=15&&y<=17));
  const glanceHit=await evaluate(`(()=>{const r=(${select}).getBoundingClientRect();return [r.x,r.y]})()`);
  assert.deepEqual(glanceHit,[at.boxX,at.boxY]);
  await event('mouseMoved', 10, 10);
  await wait(`(${select}).dataset.state==='rest'`);

  await event('mousePressed', at.x, at.y, 1);
  await event('mouseReleased', at.x, at.y);
  assert.equal(await evaluate(`(${select}).dataset.state`), 'shake');
  stills.shakeLeft = await evaluate(`(() => {
    const pet=${select};
    if(pet.dataset.frame!=='shakeLeft')return '';
    return pet.shadowRoot.querySelector('canvas').toDataURL();
  })()`);
  assert.ok(stills.shakeLeft);
  await wait(`(${select}).dataset.frame==='shakeRight'`);
  stills.shakeRight = await pose();
  assert.notEqual(stills.shakeLeft, rest);
  assert.notEqual(stills.shakeRight, stills.shakeLeft);

  await event('mousePressed', at.x, at.y, 1);
  await wait(`(${select}).hasAttribute('data-grabbed')`);
  await event('mouseMoved', at.x - 170, at.y - 230, 1);
  await wait(`(${select}).hasAttribute('data-moved')`);
  let box = await evaluate(`(()=>{const pet=${select},r=pet.getBoundingClientRect();return {x:r.x,y:r.y,moved:pet.parentNode===document.body}})()`);
  assert.deepEqual(box, {x:at.boxX - 170,y:at.boxY - 230,moved:true});
  await event('mouseMoved', at.x - 125, at.y + 130, 1);
  box = await evaluate(`(()=>{const r=(${select}).getBoundingClientRect();return {x:r.x,bottom:r.bottom}})()`);
  assert.deepEqual(box, {x:at.boxX - 125,bottom:420});
  await event('mouseReleased', at.x - 125, at.y + 130);
  assert.equal(await evaluate(`(${select}).hasAttribute('data-grabbed')`), false);
  assert.notEqual(await evaluate(`(${select}).dataset.state`), 'glance');

  await wait(`(${select}).dataset.state==='sleep'`);
  stills.sleep = await pose();
  assert.notEqual(stills.sleep, rest);
  assert.deepEqual(await headOutline(6), restingHead);
  assert.deepEqual(await pixelArea(25,3), restingPaws);
  const sleepMark = await evaluate(`(()=>{const c=(${select}).shadowRoot.querySelector('canvas').getContext('2d');
    const image=c.getImageData(29,8,11,7).data;
    const marked=Array.from(image).filter((value,index)=>index%4===3&&value>0);
    return {pixels:marked.length,soft:marked.every(value=>value>=145&&value<=150)};
  })()`);
  assert.deepEqual(sleepMark, {pixels:21,soft:true});
  assert.equal(await evaluate("catStates.has('blink')"), true);
  await evaluate("cat.activity(); cat.play('complete'); true");
  await wait(`(${select}).dataset.frame==='tailHigh'`);
  const high = stills.tailHigh = await pose();
  const liftedTip = '(x,y)=>document.querySelector("[data-white-cat-companion]").shadowRoot.querySelector("canvas")'
    + '.getContext("2d").getImageData(x,y,1,1).data[3]';
  assert.equal(await evaluate(`(${liftedTip})(30,19)`), 255);
  await wait(`(${select}).dataset.frame==='tailLow'`);
  stills.tailLow = await pose();
  assert.notEqual(stills.tailLow, high);
  assert.equal(await evaluate(`(${liftedTip})(31,23)`), 255);
  assert.equal(await evaluate(`(()=>{const c=(${select}).shadowRoot.querySelector('canvas').getContext('2d');return c.getImageData(33,4,7,24).data.every(value=>value===0)})()`), true);
  assert.equal(await evaluate(`cat.dispose();${select}===null`), true);
  if (process.env.CODE_CODEX_WHITE_CAT_STILLS) {
    const board = await evaluate(`(async()=>{
      const canvas=document.createElement('canvas');canvas.width=1120;canvas.height=178;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#edf4f8';ctx.fillRect(0,0,1120,178);
      ctx.font='14px system-ui';ctx.textAlign='center';ctx.imageSmoothingEnabled=false;
      const labels=['Rest','Glance','Shake left','Shake right','Sleep','Tail up','Tail down'];
      const urls=${JSON.stringify(Object.values(stills))};
      await Promise.all(urls.map(async (url,i)=>{
        const img=new Image();img.src=url;await img.decode();
        ctx.drawImage(img,160*i+20,15,120,96);
        ctx.fillStyle='#263540';ctx.fillText(labels[i],160*i+80,140);
      }));
      return canvas.toDataURL().split(',')[1];
    })()`);
    writeFileSync(process.env.CODE_CODEX_WHITE_CAT_STILLS, Buffer.from(board, 'base64'));
  }
  console.log('Verified early hover cancellation, eye-only glance, lowered full-size sleeping head, fixed paws, tiny Z marks, short tail, composer hits, drag, blink, and disposal.');
} finally {
  await fixture.close();
}
