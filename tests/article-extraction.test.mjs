import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUrl, isPublicAddress, UnsafeUrlError, PasteRequiredError }
    from '../dist/services/content/src/safe-fetch.js';
import { parseArticle } from '../dist/services/content/src/article.js';
import { validateArticleClaims, getArticleNextStep } from '../dist/services/content/src/claims.js';

const articleUrl = 'https://example.com/news/bus-trips';
const paragraph1 = 'Bus trips rose by 20% in 2025, according to the published annual transport report. The report covered the same area as the previous year and compared the number of journeys recorded during both reporting periods.';
const paragraph2 = 'Bus fares fell from £3 to £2. The transport authority said that the new ticket price was introduced separately from the annual reporting period. The figures are illustrative and are not real transport statistics.';

function fixture(extraHead = '', body = `<p>${paragraph1}</p><p>${paragraph2}</p>`) {
    return Buffer.from(`<!DOCTYPE html><html lang="en"><head>
        <title>Bus trips increased</title>
        <meta property="og:title" content="Bus trips increased">
        ${extraHead}
        </head><body>
        <nav>Navigation and advertisements</nav>
        <main><article><h1>Bus trips increased</h1>${body}</article></main>
        <footer>Related articles and comments</footer>
        </body></html>`);
}

const parse = html => parseArticle(html, articleUrl, 'text/html; charset=utf-8');

test('accept a public HTTP(S) URL and remove its fragment', () => {
    assert.equal(validateUrl(`${articleUrl}#main`).href, articleUrl);
});

test('reject unsafe URL schemes, IP literals, credentials and private hostnames', () => {
    for (const value of [
        'not a URL', 'file:///etc/passwd', 'http://127.0.0.1/',
        'http://2130706433/', 'http://[::1]/', 'http://[::ffff:7f00:1]/',
        'http://verification:3002/health', 'http://service.internal/',
        'http://localhost/', 'https://example.com:8443/',
        'https://name:password@example.com/'
    ]) assert.throws(() => validateUrl(value), UnsafeUrlError, value);
});

test('classify IPv4 and IPv6 destinations', () => {
    for (const value of [
        '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.0.1',
        '169.254.169.254', '100.64.0.1', '0.0.0.0', '192.0.2.1',
        '::1', '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '2001:db8::1',
        '64:ff9b::a00:1'
    ]) assert.equal(isPublicAddress(value), false, value);
    assert.equal(isPublicAddress('8.8.8.8'), true);
    assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
});

test('extract the headline and readable article body', () => {
    const article = parse(fixture());
    assert.equal(article.title, 'Bus trips increased');
    assert.equal(article.url, articleUrl);
    assert.ok(article.body.includes('Bus trips rose by 20% in 2025'));
    assert.ok(article.body.includes('Bus fares fell from £3 to £2.'));
    assert.ok(!article.body.includes('Navigation and advertisements'));
});

test('reject articles explicitly marked as paywalled', () => {
    assert.throws(() => parse(fixture('<script type="application/ld+json">{"isAccessibleForFree":false}</script>')),
        PasteRequiredError);
});

test('reject a very short article', () => {
    assert.throws(() => parse(fixture('', '<p>Only a short preview.</p>')), PasteRequiredError);
});

test('allow a long article body because only its headline is segmented', () => {
    const article = parse(fixture('', `<p>${paragraph1.repeat(120)}</p>`));
    assert.ok(article.body.length > 20000);
    assert.equal(article.title, 'Bus trips increased');
});

test('accept only excerpts present in the headline, not the body', () => {
    const article = parse(fixture());
    const candidate = { claim: 'Bus trips increased.', excerpt: 'Bus trips increased' };
    assert.deepEqual(validateArticleClaims([candidate], article), [candidate]);
    assert.deepEqual(validateArticleClaims([], article), []);
    assert.throws(() => validateArticleClaims([{ ...candidate, excerpt: 'Made-up text.' }], article));
    assert.throws(() => validateArticleClaims([
        { claim: 'Bus fares fell from £3 to £2.', excerpt: 'Bus fares fell from £3 to £2.' }
    ], article));
});

test('send the original headline to verification when there are no claims', () => {
    const article = { ...parse(fixture()), title: 'Plymouth ghost and UFO mistaken sightings survey' };
    assert.deepEqual(getArticleNextStep(article, []), {
        nextAction: 'verify',
        verificationInput: {
            kind: 'headline',
            value: article.title,
            excerpt: article.title,
            sourceUrl: article.url
        }
    });
});

test('send one extracted claim directly to verification', () => {
    const article = parse(fixture());
    const candidate = { claim: 'Bus trips increased.', excerpt: 'Bus trips increased' };
    assert.deepEqual(getArticleNextStep(article, [candidate]), {
        nextAction: 'verify',
        verificationInput: {
            kind: 'claim',
            value: candidate.claim,
            excerpt: candidate.excerpt,
            sourceUrl: article.url
        }
    });
});

test('ask for selection only when multiple claims are present', () => {
    const article = { ...parse(fixture()), title: 'Bus trips increased and fares fell' };
    const claims = [
        { claim: 'Bus trips increased.', excerpt: 'Bus trips increased' },
        { claim: 'Bus fares fell.', excerpt: 'fares fell' }
    ];
    assert.deepEqual(getArticleNextStep(article, claims), {
        nextAction: 'select', verificationInput: null
    });
});
