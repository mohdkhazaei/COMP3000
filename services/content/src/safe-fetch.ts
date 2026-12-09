import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch } from 'undici';
import ipaddr from 'ipaddr.js';

const MAX_URL_LENGTH = 2048;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT = 15000;

export class UnsafeUrlError extends Error {}
export class PasteRequiredError extends Error {}

export function validateUrl(value: string): URL {
    if (value.length > MAX_URL_LENGTH || !/^https?:\/\//i.test(value)) {
        throw new UnsafeUrlError('Enter a valid HTTP or HTTPS article URL.');
    }

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new UnsafeUrlError('Enter a valid article URL.');
    }

    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    const address = host.replace(/^\[|\]$/g, '');

    if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username || url.password || url.port ||
        isIP(address) !== 0 || !host.includes('.') ||
        /(?:^|\.)(?:localhost|local|internal|home\.arpa|onion|test|invalid)$/.test(host)
    ) {
        throw new UnsafeUrlError('Only public website URLs are allowed.');
    }

    url.hash = '';
    return url;
}

export function isPublicAddress(value: string): boolean {
    if (!isIP(value)) return false;

    const address = ipaddr.parse(value);
    if (address.range() !== 'unicast') return false;

    if (address.kind() === 'ipv6') {
        return (address.toByteArray()[0] & 0xe0) === 0x20;
    }
    return true;
}

async function resolvePublicAddress(
    hostname: string,
    signal: AbortSignal
): Promise<LookupAddress> {
    signal.throwIfAborted();

    let abort: (() => void) | undefined;
    const deadline = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
    });

    try {
        const addresses = await Promise.race([
            lookup(hostname, { all: true }),
            deadline
        ]);
        signal.throwIfAborted();

        if (
            !addresses.length ||
            addresses.some(({ address, family }) =>
                (family !== 4 && family !== 6) || !isPublicAddress(address))
        ) {
            throw new UnsafeUrlError('The website resolves to an unsafe network address.');
        }

        return addresses.find(({ family }) => family === 4) ?? addresses[0];
    } finally {
        if (abort) signal.removeEventListener('abort', abort);
    }
}

export async function fetchArticleHtml(value: string): Promise<{
    html: Buffer;
    url: string;
    contentType: string;
}> {
    let url = validateUrl(value);
    const signal = AbortSignal.timeout(FETCH_TIMEOUT);

    try {
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            const destination = await resolvePublicAddress(url.hostname, signal);


            const agent = new Agent({
                autoSelectFamily: false,
                connect: {
                    lookup: (_hostname, options, callback) => {
                        if (options.all) {
                            callback(null, [destination]);
                        } else {
                            callback(null, destination.address, destination.family);
                        }
                    }
                }
            });

            try {
                const response = await fetch(url, {
                    dispatcher: agent,
                    redirect: 'manual',
                    signal,
                    headers: {
                        'Accept': 'text/html, application/xhtml+xml',
                        'User-Agent': 'FactMatch/0.1 (article extraction prototype)'
                    }
                });

                if ([301, 302, 303, 307, 308].includes(response.status)) {
                    const location = response.headers.get('location');
                    if (!location || hop === MAX_REDIRECTS) {
                        throw new PasteRequiredError('The article redirects too many times or cannot be reached.');
                    }

 
                    let next: URL;
                    try {
                        next = new URL(location, url);
                    } catch {
                        throw new PasteRequiredError('The article returned an invalid redirect.');
                    }
                    url = validateUrl(next.href);
                    continue;
                }

                if (!response.ok) {
                    throw new PasteRequiredError('The website did not provide an accessible article.');
                }

                const contentType = response.headers.get('content-type') ?? '';
                const mime = contentType.split(';')[0].trim().toLowerCase();
                if (!['text/html', 'application/xhtml+xml'].includes(mime) || !response.body) {
                    throw new PasteRequiredError('Only HTML articles are supported.');
                }


                const reader = response.body.getReader();
                const chunks: Buffer[] = [];
                let bytes = 0;

                try {
                    while (true) {
                        const { done, value: chunk } = await reader.read();
                        if (done) break;

                        bytes += chunk.byteLength;
                        if (bytes > MAX_HTML_BYTES) {
                            throw new PasteRequiredError('The webpage is too large to download.');
                        }
                        chunks.push(Buffer.from(chunk));
                    }
                } finally {
                    reader.releaseLock();
                }

                return { html: Buffer.concat(chunks), url: url.href, contentType };
            } finally {
            
                await agent.destroy().catch(() => undefined);
            }
        }

        throw new PasteRequiredError('The article could not be reached.');
    } catch (error) {
        if (error instanceof UnsafeUrlError || error instanceof PasteRequiredError) {
            throw error;
        }
        throw new PasteRequiredError(signal.aborted
            ? 'Downloading the article timed out.'
            : 'The article could not be downloaded.');
    }
}
