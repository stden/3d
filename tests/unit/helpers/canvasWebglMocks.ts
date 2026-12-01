export function createMock2dContext(): CanvasRenderingContext2D {
  const gradient = {
    addColorStop: () => undefined,
  };
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: () => undefined,
    strokeRect: () => undefined,
    clearRect: () => undefined,
    fillText: () => undefined,
    beginPath: () => undefined,
    closePath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    bezierCurveTo: () => undefined,
    ellipse: () => undefined,
    arc: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    save: () => undefined,
    restore: () => undefined,
    translate: () => undefined,
    rotate: () => undefined,
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  } as unknown as CanvasRenderingContext2D;
}

export function installCanvas2dMock(enabled = true): void {
  const orig = HTMLCanvasElement.prototype.getContext;
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value(contextId: string) {
      if (contextId === '2d') {
        return enabled ? createMock2dContext() : null;
      }
      return typeof orig === 'function' ? orig.call(this, contextId as never) : null;
    },
  });
}

export class MockWebGLRenderer {
  public shadowMap = { enabled: false, type: 0 };
  public toneMapping = 0;
  public toneMappingExposure = 1;
  public outputColorSpace = '';
  public setPixelRatioCalls: number[] = [];
  public setSizeCalls: Array<[number, number]> = [];
  public renderCalls = 0;
  public disposed = false;

  public setPixelRatio(ratio: number): void {
    this.setPixelRatioCalls.push(ratio);
  }

  public setSize(w: number, h: number): void {
    this.setSizeCalls.push([w, h]);
  }

  public render(_scene: unknown, _camera: unknown): void {
    this.renderCalls++;
  }

  public dispose(): void {
    this.disposed = true;
  }
}
