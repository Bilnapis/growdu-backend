import { EventEmitter } from 'node:events';
import { IncomingMessage, type ClientRequest, get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { lookup } from 'node:dns';
import { Socket } from 'node:net';
import { open } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { loadTenantPdfLogo } from './tenant-pdf-logo.js';
import { tenantLogoImage } from './tenant-pdf-logo-image.js';

vi.mock('node:http', async (original) => ({
  ...(await original<typeof import('node:http')>()),
  get: vi.fn(),
}));
vi.mock('node:https', () => ({ get: vi.fn() }));
vi.mock('node:dns', () => ({ lookup: vi.fn() }));
vi.mock('node:fs/promises', () => ({ open: vi.fn() }));

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
  'base64',
);
const publicBaseUrl = 'https://api.growdu.test';
let responses: { status: number; location?: string; body?: Buffer }[];

beforeEach(() => {
  vi.resetAllMocks();
  responses = [{ status: 200, body: png }];
  vi.mocked(open).mockRejectedValue(new Error('Missing file'));
  vi.mocked(lookup).mockImplementation((_host, _options, callback) => {
    callback(null, [{ address: '93.184.216.34', family: 4 }]);
  });
  const get: typeof httpsGet = (_url, options, callback) => {
    const request = new EventEmitter() as ClientRequest;
    queueMicrotask(() => {
      options.lookup?.('logo.example', { all: false }, (error) => {
        if (error) {
          request.emit('error', error);
          return;
        }
        const fixture = responses.shift()!;
        const response = new IncomingMessage(new Socket());
        response.statusCode = fixture.status;
        response.headers = fixture.location
          ? { location: fixture.location }
          : {};
        callback?.(response);
        if (!response.destroyed) {
          response.push(fixture.body ?? Buffer.alloc(0));
          response.push(null);
        }
      });
    });
    return request;
  };
  vi.mocked(httpsGet).mockImplementation(get);
  vi.mocked(httpGet).mockImplementation(get);
});

describe('invoice PDF logo loading', () => {
  it('reads uploaded logos locally only for the configured public origin or internal path', async () => {
    const close = vi.fn();
    vi.mocked(open).mockResolvedValue({
      stat: async () => ({ size: png.length }),
      readFile: async () => png,
      close,
    } as unknown as Awaited<ReturnType<typeof open>>);
    for (const url of [
      '/uploads/tenant-logos/abc123.png',
      `${publicBaseUrl}/uploads/tenant-logos/abc123.png`,
    ]) {
      expect(await loadTenantPdfLogo(url, publicBaseUrl)).toEqual(png);
    }
    expect(close).toHaveBeenCalledTimes(2);
    expect(httpsGet).not.toHaveBeenCalled();
  });

  it('loads a public remote logo using a fresh connection and a bounded request', async () => {
    expect(
      await loadTenantPdfLogo('https://logo.example/brand.png', publicBaseUrl),
    ).toEqual(png);
    expect(httpsGet).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        agent: false,
        signal: expect.any(AbortSignal),
        lookup: expect.any(Function),
      }),
      expect.any(Function),
    );
  });

  it('retains support for existing platform uploads between 2 and 5 MB', async () => {
    const large = Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024)]);
    const close = vi.fn();
    vi.mocked(open).mockResolvedValue({
      stat: async () => ({ size: large.length }),
      readFile: async () => large,
      close,
    } as unknown as Awaited<ReturnType<typeof open>>);
    expect(
      (
        await loadTenantPdfLogo(
          '/uploads/tenant-logos/abc123.png',
          publicBaseUrl,
        )
      )?.equals(large),
    ).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });

  it('does not substitute a local upload for a foreign URL with the same pathname', async () => {
    expect(
      await loadTenantPdfLogo(
        'https://logo.example/uploads/tenant-logos/abc123.png',
        publicBaseUrl,
      ),
    ).toEqual(png);
    expect(open).not.toHaveBeenCalled();
    expect(httpsGet).toHaveBeenCalledOnce();
  });

  it.each([
    'http://127.0.0.1/logo.png',
    'http://169.254.169.254/logo.png',
    'http://[::1]/logo.png',
    'http://[::ffff:127.0.0.1]/logo.png',
    'file:///etc/passwd',
    'https://user:secret@logo.example/a.png',
    '/uploads/tenant-logos/../../private.png',
  ])('skips unsafe logo location %s', async (url) => {
    expect(await loadTenantPdfLogo(url, publicBaseUrl)).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(httpGet).not.toHaveBeenCalled();
    expect(httpsGet).not.toHaveBeenCalled();
  });

  it('rejects DNS results pointing at private networks', async () => {
    vi.mocked(lookup).mockImplementation((_host, _options, callback) =>
      callback(null, [{ address: '10.0.0.1', family: 4 }]),
    );
    expect(
      await loadTenantPdfLogo('https://logo.example/logo.png', publicBaseUrl),
    ).toBeNull();
  });

  it('revalidates redirect targets and never connects to an internal target', async () => {
    responses = [{ status: 302, location: 'http://127.0.0.1/private' }];
    expect(
      await loadTenantPdfLogo('https://logo.example/logo.png', publicBaseUrl),
    ).toBeNull();
    expect(httpsGet).toHaveBeenCalledOnce();
    expect(httpGet).not.toHaveBeenCalled();
  });

  it('rejects oversized downloads and tolerates missing uploads', async () => {
    responses = [{ status: 200, body: Buffer.alloc(5 * 1024 * 1024 + 1) }];
    expect(
      await loadTenantPdfLogo('https://logo.example/huge.png', publicBaseUrl),
    ).toBeNull();
    expect(
      await loadTenantPdfLogo(
        '/uploads/tenant-logos/missing.png',
        publicBaseUrl,
      ),
    ).toBeNull();
    expect(await loadTenantPdfLogo(null, publicBaseUrl)).toBeNull();
  });
});

describe('invoice PNG decoder validation', () => {
  it('accepts a valid transparent image but rejects damaged or excessively large PNGs', () => {
    expect(tenantLogoImage(png)).toEqual(png);
    expect(tenantLogoImage(Buffer.from('not an image'))).toBeNull();
    const huge = Buffer.from(png);
    huge.writeUInt32BE(100_000, 16);
    expect(tenantLogoImage(huge)).toBeNull();
    expect(tenantLogoImage(png.subarray(0, png.length - 10))).toBeNull();
    const corrupt = Buffer.from(png);
    corrupt[44] ^= 255;
    expect(tenantLogoImage(corrupt)).toBeNull();
  });

  it('rejects valid deflate data containing an invalid PNG row filter before PDFKit decodes it', () => {
    const encoded = deflateSync(Buffer.from([5, 0, 255]));
    const chunk = Buffer.alloc(encoded.length + 12);
    chunk.writeUInt32BE(encoded.length);
    chunk.write('IDAT', 4, 'ascii');
    encoded.copy(chunk, 8);
    const invalidFilter = Buffer.concat([
      png.subarray(0, 33),
      chunk,
      png.subarray(-12),
    ]);
    expect(tenantLogoImage(invalidFilter)).toBeNull();
  });

  it('rejects transparency and chunk names that would desynchronize the PNG decoder', () => {
    const transparency = Buffer.alloc(14);
    transparency.writeUInt32BE(2);
    transparency.write('tRNS', 4, 'latin1');
    const redundantAlpha = Buffer.concat([
      png.subarray(0, 33),
      transparency,
      png.subarray(33),
    ]);
    expect(tenantLogoImage(redundantAlpha)).toBeNull();
    const invalidChunk = Buffer.from(png);
    invalidChunk[37] |= 0x80;
    expect(tenantLogoImage(invalidChunk)).toBeNull();
  });

  it('rejects JPEG frames with zero dimensions before embedding', () => {
    const zeroWidth = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 1, 0, 0, 1, 1, 0x11, 0, 0xff,
      0xd9,
    ]);
    expect(tenantLogoImage(zeroWidth)).toBeNull();
  });
});
