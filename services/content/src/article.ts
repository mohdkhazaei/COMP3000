import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { fetchArticleHtml, PasteRequiredError } from './safe-fetch.js';

export type Article = {
    url: string;
    title: string;
    publisher: string | null;
    author: string | null;
    publishedAt: string | null;
    body: string;
};

const MAX_HEADLINE_LENGTH = 10000;
const MIN_BODY_LENGTH = 200;

export function normalizeText(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
}

function metadata(value: string | null | undefined): string | null {
    const text = normalizeText(value ?? '');
    return text && text.length <= 500 ? text : null;
}

export function parseArticle(html: Buffer, url: string, contentType: string): Article {
    try {
        const dom = new JSDOM(html, { url, contentType, virtualConsole: new VirtualConsole() });
        try {
            const document = dom.window.document;

            const paywall = [...document.querySelectorAll('script[type="application/ld+json"]')]
                .some(script => /"isAccessibleForFree"\s*:\s*(?:false|"false")(?=\s*[,}])/i
                    .test(script.textContent ?? ''));
            const tier = document.querySelector('meta[property="article:content_tier"]')
                ?.getAttribute('content')?.toLowerCase();

            if (paywall || ['locked', 'paid', 'premium'].includes(tier ?? '')) {
                throw new PasteRequiredError('This article appears to require paid access.');
            }

            const article = new Readability(document, { maxElemsToParse: 50000 }).parse();
            const title = normalizeText(article?.title ?? '');


            const fragment = JSDOM.fragment(article?.content ?? '');
            for (const element of fragment.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, br, blockquote, div')) {
                element.after(' ');
            }
            const body = normalizeText(fragment.textContent ?? '');

            if (!title || body.length < MIN_BODY_LENGTH) {
                throw new PasteRequiredError('The article did not contain enough readable text.');
            }
            if (title.length > MAX_HEADLINE_LENGTH) {
                throw new PasteRequiredError('The article headline is too long to process.');
            }

            return {
                url,
                title,
                publisher: metadata(article?.siteName),
                author: metadata(article?.byline),
                publishedAt: metadata(article?.publishedTime),
                body
            };
        } finally {
            dom.window.close();
        }
    } catch (error) {
        if (error instanceof PasteRequiredError) throw error;
        throw new PasteRequiredError('The article could not be parsed.');
    }
}

export async function extractArticle(url: string): Promise<Article> {
    const page = await fetchArticleHtml(url);
    return parseArticle(page.html, page.url, page.contentType);
}
