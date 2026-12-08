const crab = {
  palette: { o: '#452c2a', b: '#d97757', l: '#ea926e', s: '#b75c44' },
  x: 0, y: 11, eyes: [7, 16], eyeY: 14,
  // Mirror the terminal mascot's flat crown, wide arms and four small feet.
  rows: [
    '....llllllll',
    '...lbbbbbbbb',
    '...bbbbbbbbb',
    '...bbbbbbbbb',
    'l..bbbbbbbbb',
    'bb.bbbbbbbbb',
    'bbbbbbbbbbbb',
    'sbbbbbbbbbbb',
    '..sbbbbbbbbb',
    '...sssssssss',
    '....bb.bb...',
    '....bb.bb...',
    '....ss.ss...',
  ].map(half => half + [...half].reverse().join('')),
};

const whale = {
  palette: { o: '#23457c', b: '#4f89f5', l: '#83baff', s: '#3163be', w: '#c5e8ff' },
  x: 0, y: 11, eyes: [9], eyeY: 17,
  rows: [
    '.....ooooooo............',
    '...oollllllloo..........',
    '..olllbbbbbbbboo........',
    '.ollbbbbbbbbbbbo........',
    'olllbbbbbbbbbbbboo......',
    'ollbbbbbbbbbbbbbbbo.....',
    'olbbbbbbbbbbbbbbbbbo....',
    'obbbbbbbbbbbbbbbbbboo...',
    'owwbbbbbbbbbsssssbbso...',
    '.owwwbbbbbbsssssssoo....',
    '..owwwwwbbssssssoo......',
    '...oowwwwbssoooo........',
    '.....ooooooo............',
  ],
};

const flukes = {
  tailHigh: [[19,14],[20,13],[21,12],[22,11],[23,10]],
  tailSide: [[19,15],[20,14],[21,14],[22,13],[23,12]],
  tailLow: [[19,15],[20,15],[21,15],[22,14],[23,14]],
};
export const creatureClicks = {
  crab: [['clawLeft', 105], ['clawRight', 110], ['clawBoth', 140]],
  whale: [['spraySmall', 100], ['sprayHigh', 160], ['sprayFall', 150]],
};

const jets = {
  spraySmall: [[8,8],[8,9],[8,10],[7,8],[9,8]],
  sprayHigh: [[8,10],[8,9],[8,8],[8,7],[7,6],[6,5],[5,5],[9,6],[10,5],[11,5]],
  sprayFall: [[5,8],[4,9],[11,8],[12,9],[8,10]],
};

export function paintSleepMark(ctx) {
  ctx.fillStyle = '#53606e50';
  for (const [x, y] of [[29, 12], [33, 9]]) {
    for (const [dx, dy] of [[1,0],[2,0],[1,1],[0,2],[1,2]]) ctx.fillRect(x + dx, y + dy, 1, 1);
  }
}

export function paintCompanion(ctx, character, frame, look) {
  const isWhale = character === 'deepseek';
  const sprite = isWhale ? whale : crab;
  const sleeping = frame === 'sleep';
  const held = frame === 'held';
  const celebrating = frame.startsWith('tail');
  const shift = frame === 'clawLeft' ? -1 : frame === 'clawRight' ? 1 : 0;
  const lift = held || celebrating && frame === 'tailHigh' ? -2 : 0;
  const pixel = (x, y, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x + 5, y + 4, 1, 1);
  };
  const draw = (x, y, key) => pixel(x, y, sprite.palette[key]);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (isWhale) {
    const fluke = held ? flukes.tailLow : flukes[frame] ?? flukes.tailSide;
    for (const [x, y] of fluke) {
      draw(x, y + 3 + lift, 'o');
      draw(x, y + 4 + lift, 'b');
      draw(x, y + 5 + lift, 'o');
    }
    const [tipX, tipY] = fluke.at(-1);
    draw(tipX - 1, tipY + 2 + lift, 'o');
    draw(tipX + 1, tipY + 5 + lift, 'o');
    draw(tipX + 1, tipY + 4 + lift, 'l');
    const jet = jets[frame] ?? (frame === 'tailHigh' ? jets.sprayHigh : []);
    for (const [x, y] of jet) pixel(x, y + lift, '#59b4f3');
  } else {
    for (const [origin, direction, wave] of [[1,-1,frame==='clawLeft'], [22,1,frame==='clawRight']]) {
      if (!held && !wave && frame!=='clawBoth' && frame!=='tailHigh') continue;
      const x = origin + shift, y = 10 + lift;
      draw(x + direction, y, 'l');
      draw(x - direction, y, 'l');
      for (let link = y + 1; link < 17 + lift; link++) draw(x, link, 'b');
      draw(x - direction, y + 2, 'b');
    }
  }
  for (const [rowIndex, row] of sprite.rows.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === '.') continue;
      const tuck = held && !isWhale && rowIndex >= 10 ? (x < 12 ? 1 : -1) : 0;
      draw(sprite.x + x + shift + tuck, sprite.y + rowIndex + lift, row[x]);
    }
  }
  for (const x of sprite.eyes) {
    const eyeX = x + shift + (frame === 'glance' ? look : 0);
    const eyeY = sprite.eyeY + lift - (frame === 'glance' ? 1 : 0);
    draw(eyeX, eyeY, 'o');
    if (held) {
      draw(eyeX, eyeY - 1, 'o');
      draw(eyeX - 1, eyeY, 'o');
      draw(eyeX + 1, eyeY, 'o');
      draw(eyeX, eyeY, 'l');
      draw(eyeX, eyeY + 1, 'o');
    } else if (sleeping || frame === 'blink') {
      draw(eyeX - 1, eyeY, 'o');
      draw(eyeX + 1, eyeY, 'o');
    } else {
      draw(eyeX, eyeY + 1, 'o');
    }
  }
  if (held) {
    if (isWhale) {
      draw(13, 20, 's'); draw(14, 21, 's'); draw(14, 22, 'o');
    } else {
      draw(11, 15, 'o'); draw(12, 15, 'o'); draw(11, 16, 's');
    }
  }
  if (sleeping) paintSleepMark(ctx);
}
