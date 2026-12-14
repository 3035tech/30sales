import { Injectable } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { Agent as HttpAgent, request as httpRequest } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { isIP, type LookupFunction } from 'node:net';
import { isPrivateAddress } from './assert-public-evolution-target';
import { LinkPreviewDto } from '../inbox/inbox.dto';

const httpAgent = new HttpAgent({ keepAlive: false, maxSockets: 8, timeout: 10_000 });
const httpsAgent = new HttpsAgent({ keepAlive: false, maxSockets: 8, timeout: 10_000 });

function resolveAddresses(host: string): Promise<Array<{ address: string; family: number }>> {
  if (isIP(host)) return Promise.resolve([{ address: host, family: isIP(host) }]);
  return lookup(host, { all: true, verbatim: true });
}

// Validates that a hostname resolves only to public IPs at socket-creation time,
// eliminating the DNS rebinding race between lookup and connect.
const lookupPublicTarget: LookupFunction = (rawHostname, options, callback) => {
  const hostname = rawHostname.replace(/^\[|\]$/g, '').toLowerCase();
  void resolveAddresses(hostname).then((addresses) => {
    if (!addresses.length) throw new Error('DNS resolved no addresses for link preview target');
    if (addresses.some(({ address }) => isPrivateAddress(address))) throw new Error('Link preview target resolves to a private IP');
    const family = options.family;
    const candidates = family ? addresses.filter((entry) => entry.family === family) : addresses;
    if (!candidates.length) throw new Error('No address candidate for the requested address family');
    if (options.all) callback(null, candidates);
    else {
      const selected = candidates[0];
      if (!selected) throw new Error('No selected address for link preview');
      callback(null, selected.address, selected.family);
    }
  }).catch((err: unknown) => callback(err as NodeJS.ErrnoException, '', 0));
};

async function fetchHop(url: URL, signal: AbortSignal): Promise<Response | null> {
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<Response | null>((resolve) => {
    const req = transport(url, {
      method: 'GET',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; bot/1.0)', Accept: 'text/html' },
      signal,
      agent: url.protocol === 'https:' ? httpsAgent : httpAgent,
      lookup: lookupPublicTarget,
    }, (incoming) => {
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) for (const item of value) responseHeaders.append(name, item);
        else if (value !== undefined) responseHeaders.set(name, value);
      }
      const status = incoming.statusCode ?? 502;
      const body = status === 204 || status === 304 ? (incoming.resume(), null) : Readable.toWeb(incoming) as ReadableStream<Uint8Array>;
      resolve(new Response(body, { status, statusText: incoming.statusMessage, headers: responseHeaders }));
    });
    req.once('error', () => resolve(null));
    req.end();
  });
}

function extractOgTag(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const a = new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']{1,500})["']`, 'i').exec(html)
  if (a) return a[1].trim()
  const b = new RegExp(`<meta[^>]+content=["']([^"']{1,500})["'][^>]+property=["']${escaped}["']`, 'i').exec(html)
  return b ? b[1].trim() : null
}

function extractMetaName(html: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const a = new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']{1,500})["']`, 'i').exec(html)
  if (a) return a[1].trim()
  const b = new RegExp(`<meta[^>]+content=["']([^"']{1,500})["'][^>]+name=["']${escaped}["']`, 'i').exec(html)
  return b ? b[1].trim() : null
}

function extractHtmlTitle(html: string): string | null {
  const match = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)
  return match ? match[1].trim() : null
}

@Injectable()
export class LinkPreviewService {
  async getLinkPreview(rawUrl: string): Promise<LinkPreviewDto | null> {
    if (!rawUrl || rawUrl.length > 2048) return null;
    let parsed: URL;
    try { parsed = new URL(rawUrl) } catch { return null }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // Follow redirects manually so every hop is DNS-resolved and private-IP-checked.
    // redirect:'follow' would re-resolve without our check, allowing DNS rebinding attacks.
    let currentUrl = rawUrl;
    let html: string | null = null;
    for (let hop = 0; hop <= 5; hop++) {
      let hopParsed: URL;
      try { hopParsed = new URL(currentUrl) } catch { return null }
      if (hopParsed.protocol !== 'http:' && hopParsed.protocol !== 'https:') return null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      let response: Response | null;
      try {
        response = await fetchHop(hopParsed, controller.signal);
      } catch { return null } finally { clearTimeout(timer) }
      if (!response) return null;
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return null;
        try { currentUrl = new URL(location, currentUrl).href } catch { return null }
        continue;
      }
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('text/html')) return null;
      const decoder = new TextDecoder();
      const reader = response.body?.getReader();
      let chunk = ''; let totalBytes = 0;
      if (reader) {
        while (totalBytes < 300_000) {
          const { done, value } = await reader.read();
          if (done) break;
          chunk += decoder.decode(value, { stream: true }); totalBytes += value.byteLength;
          if (chunk.includes('</head>') || chunk.includes('<body')) break;
        }
        await reader.cancel().catch(() => undefined);
      }
      html = chunk;
      break;
    }
    if (!html) return null;
    const title = extractOgTag(html, 'og:title') ?? extractHtmlTitle(html);
    const description = extractOgTag(html, 'og:description') ?? extractMetaName(html, 'description');
    const rawImage = extractOgTag(html, 'og:image');
    let image: string | null = null;
    if (rawImage) { try { const imgUrl = new URL(rawImage, currentUrl); if (imgUrl.protocol === 'http:' || imgUrl.protocol === 'https:') image = imgUrl.href } catch { /* ignore */ } }
    return new LinkPreviewDto(rawUrl, title, description, image);
  }
}
