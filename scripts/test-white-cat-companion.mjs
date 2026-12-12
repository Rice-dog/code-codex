import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { delay, launchFixture } from './browser-fixture.mjs';

const plugins = resolve('packages/explorer-ui/dist/plugins');
const id = 'white-cat-companion';
const descriptor = JSON.parse(readFileSync(resolve(plugins, 'catalog.json'))).find(entry => entry.id === id);
assert.equal(descriptor.category, 'appearance');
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
    document.body.innerHTML = '<main style="position:absolute;left:40px;right:80px;top:20px;bottom:30px;overflow:hidden"><div id="composer" style="position:absolute;top:400px;left:200px;width:500px"><div id="portal" hidden style="height:30px"></div><div><div id="notice" hidden role="status" style="height:72px;position:relative"><button style="position:absolute;bottom:8px;right:20px">Upgrade</button></div><div id="anchor" style="height:100px;position:relative"><textarea style="width:100%;height:50px"></textarea><button style="position:absolute;bottom:0;right:0">Send</button></div></div></div></main>';
    ${script}
    const { mount } = window[Symbol.for('code-codex:plugin-modules:v1')].get('${id}').exports;
    window.catStates = new Set();
    window.cat = mount(document.querySelector('#anchor'), {
      blinkDelay:80, sleepDelay:1750, gestureDelay:100,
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
    return {x, y: box.y + box.height / 2, below: document.elementFromPoint(x, box.bottom + 2)?.tagName,
      send: document.elementFromPoint(button.x + 4,button.y + 4)?.textContent, overhang: box.bottom - 420,
      boxX:box.x, boxY:box.y, width:box.width};
  })()`);
  assert.equal(at.width, 38);
  assert.equal(at.overhang, 0);
  assert.equal(at.below, 'TEXTAREA');
  assert.equal(at.send, 'Send');
  const bottom = `(${select}).getBoundingClientRect().bottom`;
  const noticeButtonHit = `(() => {
    const b=document.querySelector('#notice button'),r=b.getBoundingClientRect();
    return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b;
  })()`;
  await evaluate("document.querySelector('#notice').hidden=false;true");
  assert.equal(await evaluate(noticeButtonHit),false);
  assert.deepEqual(await evaluate(`(() => {
    const pet=${select}, anchor=document.querySelector('#anchor'), r=pet.getBoundingClientRect();
    return [pet.parentNode===anchor, r.bottom-anchor.getBoundingClientRect().top, r.width,
      document.elementFromPoint(r.x+10,r.y+10)===pet];
  })()`), [true,0,38,true]);
  await evaluate("document.querySelector('#anchor > textarea').hidden=true;document.querySelector('#portal').hidden=false;true");
  assert.equal(await evaluate(`(${select}).parentNode.id`), 'anchor');
  await evaluate("document.querySelector('#notice').hidden=true;document.querySelector('#portal').hidden=true;document.querySelector('#anchor > textarea').hidden=false;true");
  assert.equal(await evaluate(bottom),420);
  const [rest, restingPixels] = await evaluate(`(() => {
    cat.play('rest');
    const canvas = (${select}).shadowRoot.querySelector('canvas');
    return [canvas.toDataURL(), Array.from(canvas.getContext('2d').getImageData(0,0,40,32).data)];
  })()`);
  stills.rest = rest;
  const restingHead = await headOutline(4);
  const restingPaws = await pixelArea(25,3);
  assert.ok(restingPaws.slice(-96).some((value,index)=>index%4===3&&value===255));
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

  const visibleNotice = await evaluate("document.querySelector('#notice').hidden=false;document.querySelector('#notice').offsetHeight");
  await event('mousePressed', at.x, at.y + visibleNotice, 1);
  await wait(`(${select}).hasAttribute('data-grabbed')`);
  assert.equal(await evaluate(`(${select}).dataset.frame`), 'held');
  const heldCat = await pose();
  assert.notEqual(heldCat, rest);
  assert.equal((await pixelArea(27,1)).every(value=>value===0), true);
  await event('mouseMoved', at.x, at.y + visibleNotice - 80, 1);
  assert.equal(await evaluate(`(${select}).hasAttribute('data-moved')`), false);
  await event('mouseMoved', at.x - 170, at.y + visibleNotice - 230, 1);
  await wait(`(${select}).hasAttribute('data-moved')`);
  let box = await evaluate(`(()=>{const pet=${select},r=pet.getBoundingClientRect();return {x:r.x,y:r.y,anchored:pet.parentNode.id==='anchor'}})()`);
  assert.deepEqual(box, {x:at.boxX - 170,y:at.boxY + visibleNotice,anchored:true});
  assert.equal(await evaluate(noticeButtonHit),true);
  await event('mouseMoved', at.x - 125, at.y + 130, 1);
  box = await evaluate(`(()=>{const r=(${select}).getBoundingClientRect();return {x:r.x,bottom:r.bottom}})()`);
  assert.deepEqual(box, {x:at.boxX - 125,bottom:420 + visibleNotice});
  assert.equal(await pose(), heldCat);
  await evaluate("cat.play('complete');true");
  assert.equal(await evaluate(`(${select}).dataset.frame`), 'held');
  await event('mouseReleased', at.x - 125, at.y + 130);
  assert.equal(await evaluate(`(${select}).dataset.state`), 'complete');
  assert.equal(await evaluate(`(${select}).hasAttribute('data-grabbed')`), false);
  await evaluate("document.querySelector('#composer').style.top='360px';document.querySelector('#notice').style.height='80px';true");
  assert.equal(await evaluate(bottom), 460);
  assert.equal(await evaluate(noticeButtonHit),true);
  await evaluate("document.querySelector('#notice').hidden=true;true");
  assert.equal(await evaluate(bottom), 380);
  assert.notEqual(await evaluate(`(${select}).dataset.state`), 'glance');

  await wait(`(${select}).dataset.state==='sleep'`);
  stills.sleep = await pose();
  assert.notEqual(stills.sleep, rest);
  assert.deepEqual(await headOutline(6), restingHead);
  assert.deepEqual(await pixelArea(25,3), restingPaws);
  const sleepMark = () => evaluate(`(()=>{
    const c=(${select}).shadowRoot.querySelector('canvas').getContext('2d');
    const alpha=c.getImageData(29,8,11,7).data;
    return Array.from(alpha).filter((value,index)=>index%4===3&&value>0);
  })()`);
  assert.deepEqual(await sleepMark(), []);
  await wait(`(${select}).dataset.frame==='sleepZ'`);
  assert.deepEqual(await sleepMark(), Array(7).fill(124));
  await wait(`(${select}).dataset.frame==='sleepFade'`);
  assert.deepEqual(await sleepMark(), Array(7).fill(83));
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

  const characterPoses = new Set([rest]);
  for (const character of ['claude', 'deepseek']) {
    const dock = await evaluate(`(() => {
      const anchor=document.querySelector('#anchor');
      const {mount}=window[Symbol.for('code-codex:plugin-modules:v1')].get('${id}').exports;
      window.catStates=new Set();
      window.cat=mount(anchor,{
        character:'${character}',blinkDelay:150,sleepDelay:1800,gestureDelay:100,onStateChange:state=>catStates.add(state)});
      const pet=${select}, box=pet.getBoundingClientRect(), edge=anchor.getBoundingClientRect();
      return {character:pet.dataset.pixelCompanion,x:box.x+24,y:box.y+20,width:box.width,overhang:box.bottom-edge.top};
    })()`);
    assert.equal(dock.character, character);
    assert.equal(dock.width, 48);
    assert.equal(dock.overhang, 0);
    const idle = await pose();
    assert.ok(!characterPoses.has(idle));
    characterPoses.add(idle);
    assert.ok((await pixelArea(27,1)).some((channel,index)=>index%4===3&&channel===255), `${character} rests on the edge`);
    if (character === 'claude') {
      const art = await pixelArea(4,24);
      for (let y=0;y<24;y++) for (let x=0;x<12;x++) {
        const left = (y*24+x)*4, right = (y*24+23-x)*4;
        assert.deepEqual(art.slice(left,left+4),art.slice(right,right+4),`Crab mirror at ${x},${y}`);
      }
    }
    await wait(`(${select}).dataset.frame==='blink'`);
    assert.notEqual(await pose(), idle);
    await wait(`(${select}).dataset.frame==='rest'`);

    await event('mouseMoved', dock.x+11, dock.y);
    await wait(`(${select}).dataset.frame==='glance'`);
    assert.notEqual(await pose(), idle);
    await event('mousePressed', dock.x, dock.y, 1);
    await event('mouseReleased', dock.x, dock.y);
    const clickFrame = character === 'claude' ? 'clawLeft' : 'spraySmall';
    await wait(`(${select}).dataset.frame==='${clickFrame}'`);
    assert.notEqual(await pose(), idle);
    if (character==='deepseek') {
      await wait(`(${select}).dataset.frame==='sprayHigh'`);
      const spray = await pixelArea(9,1);
      assert.ok(spray.some((value,index)=>index%4===3&&value===255));
    }

    await event('mousePressed', dock.x, dock.y, 1);
    await wait(`(${select}).hasAttribute('data-grabbed')`);
    assert.equal(await evaluate(`(${select}).dataset.frame`), 'held');
    const held = await pose();
    assert.notEqual(held, idle);
    assert.equal((await pixelArea(27,1)).every(value=>value===0), true);
    await event('mouseMoved', dock.x-110, dock.y-100, 1);
    assert.equal(await pose(), held);
    await event('mouseReleased', dock.x-110, dock.y-100);
    assert.equal(await evaluate(`(${select}).hasAttribute('data-moved')`), true);
    assert.equal(await evaluate(`(${select}).dataset.frame`), 'rest');
    if (character === 'claude') {
      const x = dock.x-110;
      await event('mousePressed', x, dock.y, 1);
      await wait(`(${select}).dataset.frame==='held'`);
      await evaluate(`(${select}).dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,bubbles:true}));true`);
      assert.equal(await evaluate(`(${select}).dataset.frame`), 'rest');
      await event('mouseReleased', x, dock.y);
    }
    await wait(`(${select}).dataset.frame==='sleep'`);
    assert.notEqual(await pose(), idle);
    await evaluate("cat.activity();cat.play('complete');true");
    await wait(`(${select}).dataset.frame==='tailHigh'`);
    assert.notEqual(await pose(), idle);
    assert.equal(await evaluate(`cat.dispose();${select}===null`), true);
  }
  for (const character of ['cat', 'claude', 'deepseek', 'chatgpt', 'naiwa']) {
    await evaluate(`(() => {
      window.awakeStates=[];
      const {mount}=window[Symbol.for('code-codex:plugin-modules:v1')].get('${id}').exports;
      window.cat=mount(document.querySelector('#anchor'),{character:${JSON.stringify(character)},
        awakeDelay:()=>90,blinkDelay:55,sleepDelay:150,onStateChange:state=>awakeStates.push(state)});
      cat.setWorking(true);
    })()`);
    await wait(`(${select}).dataset.frame==='awake1'`);
    assert.ok(await evaluate(`awakeStates.includes('awake') && !awakeStates.includes('sleep')`));
    await evaluate(`cat.setWorking(false)`);
    await wait(`(${select}).dataset.state==='sleep'`);
    await evaluate(`cat.setWorking(true)`);
    assert.equal(await evaluate(`(${select}).dataset.state`),'rest');
    await evaluate(`cat.dispose()`);
  }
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
  console.log('Verified existing interactions and dimensions, plus awake-idle, task sleep suppression, countdown after task and wake on task for five companions.');
} finally {
  await fixture.close();
}
