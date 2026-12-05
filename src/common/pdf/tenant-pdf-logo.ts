import { open } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { isIP } from 'node:net';
import { publicLookup, isPublic } from '../security/public-network.js';
import { join } from 'node:path';
import { tenantLogoImage } from './tenant-pdf-logo-image.js';

const maxBytes = 5 * 1024 * 1024;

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

export async function loadTenantPdfLogo(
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
          return tenantLogoImage(await file.readFile());
        } finally {
          await file.close();
        }
      } catch {
        /* A public URL may still be available on another instance. */
      }
    }
    if (logoUrl.startsWith('/')) return null;
    return tenantLogoImage(await download(url, AbortSignal.timeout(5000)));
  } catch {
    // A missing/unavailable optional logo must not prevent downloading a bill.
    return null;
  }
}
