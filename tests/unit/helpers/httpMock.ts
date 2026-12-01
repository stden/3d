import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface MockRequestOptions {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  remoteAddress?: string;
  body?: string | Buffer;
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
    this.socket =
      opts.remoteAddress === undefined ? {} : { remoteAddress: opts.remoteAddress };
  }

  public destroy(): this {
    this.destroyed = true;
    return this;
  }

  public sendBodyAndEnd(body: string | Buffer = ''): void {
    queueMicrotask(() => {
      const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
      if (buf.length > 0) {
        this.emit('data', buf);
      }
      this.emit('end');
    });
  }
}

export class MockServerResponse extends EventEmitter {
  public statusCode = 200;
  public headers: Record<string, string> = {};
  public headersSent = false;
  public writableEnded = false;
  public body = '';

  public writeHead(
    status: number,
    headers?: Record<string, string | number | readonly string[]>,
  ): this {
    this.statusCode = status;
    if (headers) {
      for (const [k, v] of Object.entries(headers)) {
        this.headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
      }
    }
    this.headersSent = true;
    return this;
  }

  public setHeader(name: string, value: string | number | readonly string[]): this {
    this.headers[name.toLowerCase()] = Array.isArray(value)
      ? value.join(', ')
      : String(value);
    return this;
  }

  public getHeader(name: string): string | undefined {
    return this.headers[name.toLowerCase()];
  }

  public write(chunk: string | Buffer): boolean {
    this.headersSent = true;
    this.body += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    return true;
  }

  public end(chunk?: string | Buffer): this {
    if (chunk !== undefined) {
      this.write(chunk);
    }
    this.headersSent = true;
    this.writableEnded = true;
    this.emit('close');
    return this;
  }

  public json<T = unknown>(): T {
    return JSON.parse(this.body) as T;
  }
}

export function createMockReqRes(opts: MockRequestOptions = {}): {
  req: IncomingMessage;
  res: MockServerResponse & ServerResponse;
  rawReq: MockIncomingMessage;
} {
  const rawReq = new MockIncomingMessage(opts);
  if (opts.body !== undefined) {
    rawReq.sendBodyAndEnd(opts.body);
  }
  const res = new MockServerResponse();
  return {
    req: rawReq as unknown as IncomingMessage,
    res: res as unknown as MockServerResponse & ServerResponse,
    rawReq,
  };
}
