import express from 'express';
import { ApiError } from '@google/genai';
import { extractArticle } from './article.js';
import { extractArticleClaims, extractTextClaims, getArticleNextStep } from './claims.js';
import { PasteRequiredError, UnsafeUrlError, validateUrl } from './safe-fetch.js';

const app = express();
const port = Number(process.env.PORT ?? 3001);

app.disable('x-powered-by');
app.use(express.json());

app.get('/health', (_req, res) => {
    res.json({ service: 'content', status: 'ok' });
});

app.post('/internal/prepare', async (req, res) => {
    const kind = req.body?.kind;
    const value = req.body?.value;

    if (
        (kind !== 'text' && kind !== 'url') ||
        typeof value !== 'string' || !value.trim() ||
        value.length > (kind === 'url' ? 2048 : 10000)
    ) {
        res.status(400).json({
            error: kind === 'url' ? 'Invalid URL input' : 'Invalid text input'
        });
        return;
    }

    try {
        if (kind === 'url') validateUrl(value.trim());

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            res.status(503).json({ error: 'Gemini API key missing' });
            return;
        }

        if (kind === 'text') {
            const claims = await extractTextClaims(value, apiKey);
            res.json({ claims });
            return;
        }

        const article = await extractArticle(value.trim());
        const claims = await extractArticleClaims(article, apiKey);

        const { body: _body, ...metadata } = article;
        res.json({ article: metadata, claims, ...getArticleNextStep(article, claims) });

    } catch (error) {
        if (error instanceof UnsafeUrlError) {
            res.status(400).json({
                code: 'INVALID_OR_UNSAFE_URL',
                error: error.message
            });
            return;
        }

        if (error instanceof PasteRequiredError) {
            res.status(422).json({
                code: 'PASTE_REQUIRED',
                error: error.message + ' Please paste the relevant text instead.'
            });
            return;
        }

        console.error('Claim extraction failed:', {
            status: error instanceof ApiError ? error.status : undefined,
            message: error instanceof Error ? error.message : String(error)
        });

        if (error instanceof ApiError && error.status === 503) {
            res.status(503).json({
                error: 'Claim extraction temporarily unavailable. Please try again.'
            });
            return;
        }

        if (error instanceof ApiError && error.status === 504) {
            res.status(504).json({
                error: 'Claim extraction timed out. Please try again.'
            });
            return;
        }

        res.status(502).json({ error: 'Failed to extract claims' });
    }
});

app.listen(port, '0.0.0.0', () => {
    console.log('content listening on port ' + port);
});
