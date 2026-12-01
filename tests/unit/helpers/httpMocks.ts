import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface MockRequestOptions {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: string | Buffer;
  remoteAddress?: string;
  chunks?: Array<string | Buffer>;
  emitErrorAfterData?: Error;
}

export class MockIncomingMessage extends EventEmitter {
  public method?: string;
  public url?: string;
  public headers: Record<string, string | string[] | undefined>;
  public socket: { remoteAddress?: string };
  public destroyed = false;

  constructor(opts: MockRequestOptions = {}) {
    super();
    this.method = opts.method;
    this.url = opts.url;
    this.headers = opts.headers ?? {};
    this.socket = { remoteAddress: opts.remoteAddress };
  }

  public destroy(): this {
    this.destroyed = true;
    return this;
  }

  public pump(opts: MockRequestOptions): void {
    queueMicrotask(() => {
      if (opts.chunks) {
        for (const c of opts.chunks) {
          this.emit('data', Buffer.isBuffer(c) ? c : Buffer.from(c, 'utf8'));
        }
      } else if (opts.body !== undefined) {
        this.emit('data', Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(opts.body, 'utf8'));
      }
      if (opts.emitErrorAfterData) {
        this.emit('error', opts.emitErrorAfterData);
      } else {
        this.emit('end');
      }
    });
  }
}

export class MockServerResponse extends EventEmitter {
  public statusCode = 200;
  public headersSent = false;
  public headers: Record<string, string | string[]> = {};
  public chunks: Buffer[] = [];
  public ended = false;

  public writeHead(
    statusCode: number,
    headers?: Record<string, string | number | readonly string[]>,
  ): this {
    this.statusCode = statusCode;
    this.headersSent = true;
    if (headers) {
      for (const [k, v] of Object.entries(headers)) {
        this.headers[k.toLowerCase()] = Array.isArray(v) ? v.map(String) : String(v);
      }
    }
    return this;
  }

  public setHeader(name: string, value: string | string[]): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }

  public getHeader(name: string): string | string[] | undefined {
    return this.headers[name.toLowerCase()];
  }

  public write(chunk: string | Uint8Array): boolean {
    this.headersSent = true;
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return true;
  }

  public end(chunk?: string | Uint8Array | (() => void), cb?: () => void): this {
    if (typeof chunk === 'function') {
      cb = chunk;
      chunk = undefined;
    }
    if (chunk !== undefined) {
      this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    this.headersSent = true;
    this.ended = true;
    this.emit('finish');
    if (cb) cb();
    return this;
  }

  public bodyText(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }

  public bodyJson<T = unknown>(): T {
    return JSON.parse(this.bodyText()) as T;
  }

  public triggerClose(): void {
    this.emit('close');
  }
}

export function createHttpPair(opts: MockRequestOptions = {}): {
  req: IncomingMessage;
  mockReq: MockIncomingMessage;
  res: ServerResponse;
  mockRes: MockServerResponse;
} {
  const mockReq = new MockIncomingMessage(opts);
  const mockRes = new MockServerResponse();
  if (
    opts.body !== undefined ||
    opts.chunks !== undefined ||
    opts.emitErrorAfterData !== undefined ||
    ['POST', 'PUT', 'PATCH'].includes((opts.method ?? '').toUpperCase())
  ) {
    mockReq.pump(opts);
  }
  return {
    req: mockReq as unknown as IncomingMessage,
    mockReq,
    res: mockRes as unknown as ServerResponse,
    mockRes,
  };
}
