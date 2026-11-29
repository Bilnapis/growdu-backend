import { lookup } from 'node:dns';
import { open } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { join } from 'node:path';
import { invoiceLogoImage } from './invoice-pdf-logo-image.js';

const maxBytes = 5 * 1024 * 1024;
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
] as const)
  blocked.addSubnet(network, prefix, 'ipv6');
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

function isPublic(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  return (
    family === 6 &&
    globalIpv6.check(address, 'ipv6') &&
    !blocked.check(address, 'ipv6')
  );
}

// Validate DNS results in the socket's lookup itself so the connection uses the
// checked address, including after redirects, without a second DNS resolution.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    const address = addresses.find((candidate) => isPublic(candidate.address));
    if (!address) return callback(new Error('Logo host is not public'), '');
    callback(null, options.all ? [address] : address.address, address.family);
  });
};

function download(
  url: URL,
  signal: AbortSignal,
  redirects = 2,
): Promise<Buffer | null> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (isIP(host) && !isPublic(host))
  )
    return Promise.resolve(null);
  return new Promise((resolve) => {
    const get = url.protocol === 'https:' ? httpsGet : httpGet;
    const request = get(
      url,
      {
        lookup: publicLookup,
        agent: false,
        signal,
        maxHeaderSize: 8192,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (
          [301, 302, 303, 307, 308].includes(status) &&
          response.headers.location &&
          redirects > 0
        ) {
          response.destroy();
          try {
            resolve(
              download(
                new URL(response.headers.location, url),
                signal,
                redirects - 1,
              ),
            );
          } catch {
            resolve(null);
          }
          return;
        }
        if (
          status !== 200 ||
          Number(response.headers['content-length']) > maxBytes
        ) {
          response.destroy();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        let length = 0;
        response.on('data', (chunk: Buffer) => {
          length += chunk.length;
          if (length > maxBytes) {
            response.destroy();
            resolve(null);
          } else chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', () => resolve(null));
        response.on('aborted', () => resolve(null));
      },
    );
    request.on('error', () => resolve(null));
  });
}

export async function loadInvoiceLogo(
  logoUrl: string | null,
  publicBaseUrl: string,
): Promise<Buffer | null> {
  if (!logoUrl) return null;
  try {
    const url = new URL(logoUrl, 'https://local-upload.invalid');
    const filename =
      /^\/uploads\/tenant-logos\/([0-9a-f-]+\.(?:png|jpg))$/i.exec(
        url.pathname,
      )?.[1];
    if (
      filename &&
      (logoUrl.startsWith('/') || url.origin === new URL(publicBaseUrl).origin)
    ) {
      try {
        const file = await open(
          join(process.cwd(), 'uploads', 'tenant-logos', filename),
          'r',
        );
        try {
          if ((await file.stat()).size > maxBytes) return null;
          return invoiceLogoImage(await file.readFile());
        } finally {
          await file.close();
        }
      } catch {
        /* A public URL may still be available on another instance. */
      }
    }
    if (logoUrl.startsWith('/')) return null;
    return invoiceLogoImage(await download(url, AbortSignal.timeout(5000)));
  } catch {
    // A missing/unavailable optional logo must not prevent downloading a bill.
    return null;
  }
}
