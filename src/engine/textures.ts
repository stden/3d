import * as THREE from 'three';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface GroundTexturePair {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export function createGroundTexture(biomeId: string): GroundTexturePair {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d');

  const palettes: Record<string, { base: string; stone: string; moss: string; mud: string }> = {
    temple: { base: '#211c18', stone: '#363331', moss: '#273526', mud: '#161210' },
    'emerald-wilds': { base: '#182319', stone: '#2d3730', moss: '#264429', mud: '#121a13' },
    'wind-archipelago': { base: '#242934', stone: '#3c4352', moss: '#2d3d42', mud: '#181c24' },
    'sunken-echo': { base: '#15202b', stone: '#2b3947', moss: '#1f3f45', mud: '#0d151d' },
    'ash-citadel': { base: '#1f1618', stone: '#35272b', moss: '#3f221b', mud: '#120b0d' },
  };
  const pal = palettes[biomeId] ?? palettes.temple;
  const rng = seededRand(biomeId.length * 9173 + 42);

  if (ctx && rctx) {
    ctx.fillStyle = pal.base;
    ctx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#cfcfcf';
    rctx.fillRect(0, 0, size, size);

    // Muddy & mossy organic ground patches
    for (let i = 0; i < 480; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 8 + rng() * 34;
      const ry = 6 + rng() * 24;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rng() * Math.PI);
      ctx.fillStyle = rng() > 0.45 ? pal.mud : pal.moss;
      ctx.globalAlpha = 0.28 + rng() * 0.35;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Weathered cobblestone slabs
    for (let gx = 0; gx < 10; gx++) {
      for (let gy = 0; gy < 10; gy++) {
        if (rng() < 0.34) continue;
        const px = gx * (size / 10) + (rng() - 0.5) * 14;
        const py = gy * (size / 10) + (rng() - 0.5) * 14;
        const w = 22 + rng() * 22;
        const h = 18 + rng() * 20;
        ctx.fillStyle = pal.stone;
        ctx.globalAlpha = 0.42 + rng() * 0.25;
        ctx.fillRect(px, py, w, h);
        ctx.strokeStyle = '#0d0c0c';
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 2;
        ctx.strokeRect(px, py, w, h);
      }
    }

    // Wet puddles (glossy low-roughness spots that reflect warm lantern light)
    for (let i = 0; i < 16; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 18 + rng() * 38;
      const ry = 12 + rng() * 26;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rng() * Math.PI);
      ctx.fillStyle = '#0d1522';
      ctx.globalAlpha = 0.58;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      rctx.save();
      rctx.translate(x, y);
      rctx.rotate(rng() * Math.PI);
      rctx.fillStyle = '#1f1f1f';
      rctx.globalAlpha = 0.85;
      rctx.beginPath();
      rctx.ellipse(0, 0, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
      rctx.fill();
      rctx.restore();
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(5, 5);
  map.colorSpace = THREE.SRGBColorSpace;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(5, 5);

  return { map, roughnessMap };
}

export function createStoneTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = seededRand(771);

  if (ctx) {
    ctx.fillStyle = '#2d3138';
    ctx.fillRect(0, 0, size, size);

    const rows = 6;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const cols = 4;
      const colW = size / cols;
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset;
        const y = r * rowH;
        const shade = Math.floor(42 + rng() * 26);
        ctx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 7})`;
        ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
      }
    }

    // Moss & weathering streaks
    for (let i = 0; i < 65; i++) {
      ctx.fillStyle = rng() > 0.35 ? 'rgba(42, 66, 44, 0.32)' : 'rgba(12, 14, 18, 0.35)';
      ctx.beginPath();
      ctx.arc(rng() * size, rng() * size, 4 + rng() * 14, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWoodTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = seededRand(313);

  if (ctx) {
    ctx.fillStyle = '#332216';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 110; i++) {
      const y = rng() * size;
      ctx.strokeStyle = rng() > 0.5 ? 'rgba(20, 12, 7, 0.55)' : 'rgba(76, 51, 31, 0.35)';
      ctx.lineWidth = 1 + rng() * 3;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(size * 0.3, y + (rng() - 0.5) * 8, size * 0.7, y + (rng() - 0.5) * 8, size, y);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSkyDomeTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const rng = seededRand(909);

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0.0, '#070b18');
    grad.addColorStop(0.45, '#121d33');
    grad.addColorStop(0.76, '#1f2e48');
    grad.addColorStop(0.92, '#3a343b');
    grad.addColorStop(1.0, '#1c1821');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Painterly moody twilight clouds
    for (let i = 0; i < 85; i++) {
      const x = rng() * width;
      const y = height * (0.28 + rng() * 0.48);
      const rx = 50 + rng() * 140;
      const ry = 14 + rng() * 34;
      ctx.fillStyle = rng() > 0.25 ? 'rgba(18, 28, 46, 0.42)' : 'rgba(94, 72, 62, 0.16)';
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle stars in upper canopy
    for (let i = 0; i < 240; i++) {
      const x = rng() * width;
      const y = rng() * height * 0.46;
      ctx.fillStyle = `rgba(220, 234, 255, ${0.25 + rng() * 0.65})`;
      ctx.fillRect(x, y, rng() > 0.85 ? 2 : 1, rng() > 0.85 ? 2 : 1);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255, 248, 220, 1)');
    grad.addColorStop(0.28, 'rgba(255, 196, 98, 0.78)');
    grad.addColorStop(0.62, 'rgba(235, 128, 52, 0.24)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createSignpostLabelTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#382517';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#1b1109';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 504, 120);

    // Subtle wood grain lines
    ctx.strokeStyle = 'rgba(20, 12, 6, 0.45)';
    ctx.lineWidth = 2;
    for (let y = 18; y < 120; y += 22) {
      ctx.beginPath();
      ctx.moveTo(12, y);
      ctx.lineTo(500, y + 3);
      ctx.stroke();
    }

    // Engraved warm parchment lettering
    ctx.font = 'bold 34px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#140c06';
    ctx.fillText(label.toUpperCase(), 258, 66);
    ctx.fillStyle = '#e7c98f';
    ctx.fillText(label.toUpperCase(), 256, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
