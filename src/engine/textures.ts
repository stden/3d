import * as THREE from 'three';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(
  width: number,
  height: number,
): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext('2d') };
}

function makeRepeatTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isSrgb: boolean,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isSrgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

export interface GroundTexturePair {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export interface SurfaceTexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export interface WindowTexturePair {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

export function createGroundTexture(biomeId: string): GroundTexturePair {
  const size = 512;
  const { canvas: colorCanvas, ctx } = makeCanvas(size, size);
  const { canvas: roughCanvas, ctx: rctx } = makeCanvas(size, size);
  const { canvas: bumpCanvas, ctx: bctx } = makeCanvas(size, size);

  const palettes: Record<
    string,
    { base: string; stone: string; stoneHi: string; moss: string; mud: string }
  > = {
    temple: { base: '#4c4136', stone: '#787166', stoneHi: '#9b9387', moss: '#476342', mud: '#352c23' },
    'emerald-wilds': {
      base: '#344f38',
      stone: '#5e6d61',
      stoneHi: '#7e9182',
      moss: '#43784a',
      mud: '#283d2c',
    },
    'wind-archipelago': {
      base: '#495469',
      stone: '#7a879e',
      stoneHi: '#9eabc4',
      moss: '#526f78',
      mud: '#353e4e',
    },
    'sunken-echo': { base: '#2c465e', stone: '#546e85', stoneHi: '#7695b0', moss: '#377378', mud: '#1e3346' },
    'ash-citadel': { base: '#473338', stone: '#6e585d', stoneHi: '#8c7278', moss: '#734436', mud: '#2e1f23' },
  };
  const pal = palettes[biomeId] ?? palettes.temple;
  const rng = seededRand(biomeId.length * 9173 + 42);

  if (ctx && rctx && bctx) {
    ctx.fillStyle = pal.base;
    ctx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#707070';
    bctx.fillRect(0, 0, size, size);

    // Rich organic soil, moss, and wagon-track texture
    for (let i = 0; i < 520; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 8 + rng() * 34;
      const ry = 6 + rng() * 22;
      const rot = rng() * Math.PI;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = rng() > 0.44 ? pal.mud : pal.moss;
      ctx.globalAlpha = 0.28 + rng() * 0.34;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      bctx.save();
      bctx.translate(x, y);
      bctx.rotate(rot);
      bctx.fillStyle = rng() > 0.5 ? '#888888' : '#5c5c5c';
      bctx.globalAlpha = 0.25;
      bctx.beginPath();
      bctx.ellipse(0, 0, rx * 0.85, ry * 0.85, 0, 0, Math.PI * 2);
      bctx.fill();
      bctx.restore();
    }

    // Fine beveled cobblestones with realistic mortar crevices
    for (let gx = 0; gx < 18; gx++) {
      for (let gy = 0; gy < 18; gy++) {
        if (rng() < 0.26) continue;
        const cell = size / 18;
        const px = gx * cell + (rng() - 0.5) * 6;
        const py = gy * cell + (rng() - 0.5) * 6;
        const w = 13 + rng() * 12;
        const h = 11 + rng() * 11;
        ctx.fillStyle = pal.stone;
        ctx.globalAlpha = 0.48 + rng() * 0.26;
        ctx.fillRect(px, py, w, h);
        ctx.fillStyle = pal.stoneHi;
        ctx.globalAlpha = 0.36;
        ctx.fillRect(px + 1, py + 1, w - 2, 2.5);
        ctx.strokeStyle = '#1b1714';
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px, py, w, h);

        bctx.fillStyle = '#cfcfcf';
        bctx.globalAlpha = 0.62;
        bctx.fillRect(px + 1, py + 1, w - 2, h - 2);
      }
    }

    // Subtle grass & grit grain
    ctx.globalAlpha = 0.38;
    for (let i = 0; i < 280; i++) {
      ctx.fillStyle = rng() > 0.5 ? pal.moss : '#998b73';
      ctx.fillRect(rng() * size, rng() * size, 2 + rng() * 2.5, 2 + rng() * 2.5);
    }

    // Mirror-glossy rainwater puddles (dark mirror surface catching lantern & sunset sky reflections)
    for (let i = 0; i < 14; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 14 + rng() * 28;
      const ry = 10 + rng() * 20;
      const rot = rng() * Math.PI;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      const puddleGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
      puddleGrad.addColorStop(0, '#273a4f');
      puddleGrad.addColorStop(0.7, '#1d2b3b');
      puddleGrad.addColorStop(1, 'rgba(28, 36, 44, 0)');
      ctx.fillStyle = puddleGrad;
      ctx.globalAlpha = 0.72;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      rctx.save();
      rctx.translate(x, y);
      rctx.rotate(rot);
      rctx.fillStyle = '#080808';
      rctx.globalAlpha = 0.96;
      rctx.beginPath();
      rctx.ellipse(0, 0, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
      rctx.fill();
      rctx.restore();

      bctx.save();
      bctx.translate(x, y);
      bctx.rotate(rot);
      bctx.fillStyle = '#404040';
      bctx.globalAlpha = 0.65;
      bctx.beginPath();
      bctx.ellipse(0, 0, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
      bctx.fill();
      bctx.restore();
    }
  }

  return {
    map: makeRepeatTexture(colorCanvas, 5, 5, true),
    roughnessMap: makeRepeatTexture(roughCanvas, 5, 5, false),
    bumpMap: makeRepeatTexture(bumpCanvas, 5, 5, false),
  };
}

export function createStoneTexture(): SurfaceTexturePair {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const { canvas: bumpCanvas, ctx: bctx } = makeCanvas(size, size);
  const rng = seededRand(771);

  if (ctx && bctx) {
    ctx.fillStyle = '#484d56';
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#363636';
    bctx.fillRect(0, 0, size, size);

    const rows = 8;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const cols = 5;
      const colW = size / cols;
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset;
        const y = r * rowH;
        const shade = Math.floor(94 + rng() * 44);
        const warmShift = Math.floor(rng() * 12);
        ctx.fillStyle = `rgb(${shade + warmShift}, ${shade + 4}, ${shade + 6})`;
        ctx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
        // Chiseled highlight top edge
        ctx.fillStyle = `rgba(225, 220, 210, 0.22)`;
        ctx.fillRect(x + 4, y + 4, colW - 8, 4);

        bctx.fillStyle = `rgb(${Math.floor(170 + rng() * 55)}, ${Math.floor(170 + rng() * 55)}, ${Math.floor(170 + rng() * 55)})`;
        bctx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
      }
    }

    for (let i = 0; i < 75; i++) {
      ctx.fillStyle = rng() > 0.4 ? 'rgba(72, 92, 64, 0.16)' : 'rgba(36, 38, 44, 0.18)';
      ctx.beginPath();
      ctx.arc(rng() * size, rng() * size, 3 + rng() * 10, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return {
    map: makeRepeatTexture(canvas, 1, 1, true),
    bumpMap: makeRepeatTexture(bumpCanvas, 1, 1, false),
  };
}

export function createWoodTexture(): SurfaceTexturePair {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const { canvas: bumpCanvas, ctx: bctx } = makeCanvas(size, size);
  const rng = seededRand(313);

  if (ctx && bctx) {
    ctx.fillStyle = '#694a2f';
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#909090';
    bctx.fillRect(0, 0, size, size);

    const planks = 6;
    const plankH = size / planks;
    for (let p = 0; p < planks; p++) {
      const y = p * plankH;
      ctx.fillStyle = p % 2 === 0 ? '#745235' : '#5e4128';
      ctx.fillRect(0, y + 2, size, plankH - 4);
      ctx.fillStyle = '#2d1c10';
      ctx.fillRect(0, y, size, 3);
      bctx.fillStyle = '#383838';
      bctx.fillRect(0, y, size, 4);

      // Brass/iron plank nails
      ctx.fillStyle = '#2b241d';
      ctx.beginPath();
      ctx.arc(16, y + plankH * 0.5, 3.5, 0, Math.PI * 2);
      ctx.arc(size - 16, y + plankH * 0.5, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = 0; i < 160; i++) {
      const y = rng() * size;
      const shade = rng() > 0.45 ? 'rgba(42, 24, 12, 0.42)' : 'rgba(148, 108, 68, 0.32)';
      ctx.strokeStyle = shade;
      ctx.lineWidth = 1.2 + rng() * 3;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(size * 0.33, y + (rng() - 0.5) * 10, size * 0.66, y + (rng() - 0.5) * 10, size, y);
      ctx.stroke();

      bctx.strokeStyle = rng() > 0.5 ? '#666666' : '#c0c0c0';
      bctx.lineWidth = 1.5;
      bctx.beginPath();
      bctx.moveTo(0, y);
      bctx.lineTo(size, y + (rng() - 0.5) * 4);
      bctx.stroke();
    }
  }

  return {
    map: makeRepeatTexture(canvas, 1, 1, true),
    bumpMap: makeRepeatTexture(bumpCanvas, 1, 1, false),
  };
}

export function createHalfTimberTexture(): SurfaceTexturePair {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const { canvas: bumpCanvas, ctx: bctx } = makeCanvas(size, size);
  const rng = seededRand(515);

  if (ctx && bctx) {
    // Warm aged cream plaster background
    ctx.fillStyle = '#cfc2a6';
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#8a8a8a';
    bctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(182, 166, 134, 0.35)' : 'rgba(228, 218, 196, 0.28)';
      ctx.beginPath();
      ctx.arc(rng() * size, rng() * size, 8 + rng() * 24, 0, Math.PI * 2);
      ctx.fill();
    }

    // Dark oak Tudor beams & diagonal braces
    const drawBeam = (x: number, y: number, w: number, h: number) => {
      ctx.fillStyle = '#3f2a1b';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(116, 82, 52, 0.4)';
      ctx.fillRect(x + 2, y + 2, Math.max(2, w - 4), 4);
      bctx.fillStyle = '#dedede';
      bctx.fillRect(x, y, w, h);
    };
    drawBeam(0, 0, size, 28);
    drawBeam(0, size - 28, size, 28);
    drawBeam(0, size * 0.48, size, 24);
    for (const bx of [0, size * 0.33, size * 0.66, size - 26]) {
      drawBeam(bx, 0, 26, size);
    }

    ctx.strokeStyle = '#3f2a1b';
    ctx.lineWidth = 20;
    ctx.beginPath();
    ctx.moveTo(16, 16);
    ctx.lineTo(size * 0.34, size * 0.5);
    ctx.moveTo(size - 16, 16);
    ctx.lineTo(size * 0.68, size * 0.5);
    ctx.stroke();

    bctx.strokeStyle = '#d4d4d4';
    bctx.lineWidth = 20;
    bctx.beginPath();
    bctx.moveTo(16, 16);
    bctx.lineTo(size * 0.34, size * 0.5);
    bctx.moveTo(size - 16, 16);
    bctx.lineTo(size * 0.68, size * 0.5);
    bctx.stroke();
  }

  return {
    map: makeRepeatTexture(canvas, 2, 1, true),
    bumpMap: makeRepeatTexture(bumpCanvas, 2, 1, false),
  };
}

export function createRoofShingleTexture(): SurfaceTexturePair {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const { canvas: bumpCanvas, ctx: bctx } = makeCanvas(size, size);
  const rng = seededRand(829);

  if (ctx && bctx) {
    ctx.fillStyle = '#353d4a';
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#404040';
    bctx.fillRect(0, 0, size, size);

    const rows = 14;
    const cols = 10;
    const rowH = size / rows;
    const colW = size / cols;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset;
        const y = r * rowH;
        const v = Math.floor(66 + rng() * 34);
        ctx.fillStyle = `rgb(${v}, ${v + 8}, ${v + 20})`;
        ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 3);
        ctx.fillStyle = 'rgba(175, 195, 220, 0.25)';
        ctx.fillRect(x + 2, y + 2, colW - 4, 3);
        ctx.fillStyle = 'rgba(16, 20, 28, 0.6)';
        ctx.fillRect(x + 1, y + rowH - 3, colW - 2, 3);

        bctx.fillStyle = `rgb(${150 + Math.floor(rng() * 60)}, ${150 + Math.floor(rng() * 60)}, ${150 + Math.floor(rng() * 60)})`;
        bctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
      }
    }
  }

  return {
    map: makeRepeatTexture(canvas, 3, 3, true),
    bumpMap: makeRepeatTexture(bumpCanvas, 3, 3, false),
  };
}

export function createWindowTexture(): WindowTexturePair {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const { canvas: emisCanvas, ctx: ectx } = makeCanvas(size, size);

  if (ctx && ectx) {
    const drawPanes = (target: CanvasRenderingContext2D, frameHex: string) => {
      const grad = target.createRadialGradient(
        size * 0.5,
        size * 0.55,
        8,
        size * 0.5,
        size * 0.55,
        size * 0.65,
      );
      grad.addColorStop(0, '#fff7cf');
      grad.addColorStop(0.5, '#ffbe4d');
      grad.addColorStop(1, '#c96816');
      target.fillStyle = grad;
      target.fillRect(0, 0, size, size);

      target.strokeStyle = frameHex;
      target.lineWidth = 14;
      target.strokeRect(7, 7, size - 14, size - 14);
      target.lineWidth = 8;
      for (const pos of [size * 0.33, size * 0.66]) {
        target.beginPath();
        target.moveTo(pos, 0);
        target.lineTo(pos, size);
        target.moveTo(0, pos);
        target.lineTo(size, pos);
        target.stroke();
      }
    };
    drawPanes(ctx, '#332014');
    drawPanes(ectx, '#080504');
  }

  return {
    map: makeRepeatTexture(canvas, 1, 1, true),
    emissiveMap: makeRepeatTexture(emisCanvas, 1, 1, true),
  };
}

export function createTavernSignTexture(): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  if (ctx) {
    ctx.fillStyle = '#5c3f28';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#291a0e';
    ctx.lineWidth = 12;
    ctx.strokeRect(6, 6, size - 12, size - 12);

    // Golden cauldron emblem inspired by tavern crossroads signpost
    ctx.fillStyle = '#f2c874';
    ctx.beginPath();
    ctx.ellipse(128, 152, 52, 42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(88, 106, 80, 14);

    // Rising steam waves
    ctx.strokeStyle = '#f8e4bc';
    ctx.lineWidth = 6;
    for (const sx of [104, 128, 152]) {
      ctx.beginPath();
      ctx.moveTo(sx, 94);
      ctx.bezierCurveTo(sx - 8, 76, sx + 8, 62, sx, 46);
      ctx.stroke();
    }
  }
  return makeRepeatTexture(canvas, 1, 1, true);
}

export function createSkyDomeTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const { canvas, ctx } = makeCanvas(width, height);
  const rng = seededRand(909);

  if (ctx) {
    // Luminous blue-hour twilight sky with warm sunset horizon band
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0.0, '#192b4d');
    grad.addColorStop(0.38, '#365884');
    grad.addColorStop(0.68, '#6f8eb3');
    grad.addColorStop(0.84, '#e3a668');
    grad.addColorStop(0.92, '#f5c77e');
    grad.addColorStop(1.0, '#3a4259');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Sculpted evening clouds lit golden underneath
    for (let i = 0; i < 95; i++) {
      const x = rng() * width;
      const y = height * (0.24 + rng() * 0.54);
      const rx = 55 + rng() * 145;
      const ry = 14 + rng() * 34;
      ctx.fillStyle = rng() > 0.35 ? 'rgba(42, 66, 102, 0.38)' : 'rgba(246, 192, 126, 0.28)';
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Distant pine ridge silhouette along the lower horizon
    ctx.fillStyle = 'rgba(26, 42, 64, 0.72)';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.89);
    for (let px = 0; px <= width; px += 14) {
      const spireH = 12 + rng() * 28;
      ctx.lineTo(px, height * 0.89 - spireH);
      ctx.lineTo(px + 7, height * 0.89 - 4);
    }
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();

    // Subtle crisp upper stars
    for (let i = 0; i < 200; i++) {
      const x = rng() * width;
      const y = rng() * height * 0.42;
      ctx.fillStyle = `rgba(232, 242, 255, ${0.32 + rng() * 0.65})`;
      ctx.fillRect(x, y, rng() > 0.85 ? 2 : 1, rng() > 0.85 ? 2 : 1);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255, 250, 224, 1)');
    grad.addColorStop(0.28, 'rgba(255, 200, 102, 0.82)');
    grad.addColorStop(0.62, 'rgba(240, 140, 62, 0.28)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createSignpostLabelTexture(label: string): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 128);
  if (ctx) {
    ctx.fillStyle = '#5b3f27';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#26180c';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 504, 120);

    // Wood grain seams
    ctx.strokeStyle = 'rgba(34, 20, 10, 0.42)';
    ctx.lineWidth = 2;
    for (let y = 18; y < 120; y += 22) {
      ctx.beginPath();
      ctx.moveTo(12, y);
      ctx.lineTo(500, y + 3);
      ctx.stroke();
    }

    // Warm engraved gold-parchment lettering
    ctx.font = 'bold 34px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1b1008';
    ctx.fillText(label.toUpperCase(), 258, 66);
    ctx.fillStyle = '#f8e4bc';
    ctx.fillText(label.toUpperCase(), 256, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
