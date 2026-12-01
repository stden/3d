import { vi } from 'vitest';

export interface MockGradient {
  addColorStop: (offset: number, color: string) => void;
}

export interface MockCanvasContext2D {
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  fillRect: (x: number, y: number, w: number, h: number) => void;
  strokeRect: (x: number, y: number, w: number, h: number) => void;
  clearRect: (x: number, y: number, w: number, h: number) => void;
  beginPath: () => void;
  closePath: () => void;
  ellipse: (
    x: number,
    y: number,
    rx: number,
    ry: number,
    rot: number,
    start: number,
    end: number,
  ) => void;
  arc: (x: number, y: number, r: number, start: number, end: number) => void;
  fill: () => void;
  stroke: () => void;
  save: () => void;
  restore: () => void;
  translate: (x: number, y: number) => void;
  rotate: (angle: number) => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  bezierCurveTo: (
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ) => void;
  fillText: (text: string, x: number, y: number) => void;
  createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => MockGradient;
  createRadialGradient: (
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ) => MockGradient;
}

export function createMockCanvas2D(): MockCanvasContext2D {
  const noop = () => {};
  const grad = (): MockGradient => ({ addColorStop: noop });
  return {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    font: '10px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    ellipse: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    moveTo: noop,
    lineTo: noop,
    bezierCurveTo: noop,
    fillText: noop,
    createLinearGradient: grad,
    createRadialGradient: grad,
  };
}

export function stubCanvas2D(
  mode: 'mock' | 'null' | ((callIndex: number) => boolean) = 'mock',
) {
  let callIndex = 0;
  return vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(((contextId: string) => {
      if (contextId !== '2d') return null;
      const idx = callIndex++;
      const allow =
        mode === 'mock' ? true : mode === 'null' ? false : mode(idx);
      return allow ? (createMockCanvas2D() as unknown as CanvasRenderingContext2D) : null;
    }) as HTMLCanvasElement['getContext']);
}
