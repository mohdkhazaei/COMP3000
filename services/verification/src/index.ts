import express from 'express';

type ExaSearchResult = {
    title?: string;
    url: string;
    publishedDate?: string;
    highlights?: string[];
};

const app = express();
const port = Number(process.env.PORT ?? 3002);

app.disable('x-powered-by');
app.use(express.json());

app.get('/health', (_req, res) => {
    res.json({
        service: 'verification',
        status: 'ok'
    });
});

app.post('/internal/search', async (req, res) => {
    const claim = req.body?.claim;

    if (
        typeof claim !== 'string' ||
        !claim.trim() ||
        claim.length > 500
    ) {
        res.status(400).json({
            error: 'Invalid claim input'
        });
        return;
    }

    const apiKey = process.env.EXA_API_KEY;

    if (!apiKey) {
        res.status(503).json({
            error: 'Exa API key missing'
        });
        return;
    }

    try {
        const response = await fetch(
            'https://api.exa.ai/search',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey
                },
                body: JSON.stringify({
                    query: claim.trim(),
                    type: 'lite',
                    numResults: 5,
                    contents: {
                        highlights: true
                    }
                }),
                signal: AbortSignal.timeout(15000)
            }
        );

        if (!response.ok) {
            console.error('Exa API error:', response.status);

            res.status(response.status === 429 ? 429 : 502).json({
                error: 'Exa search failed'
            });
            return;
        }

        const data = (await response.json()) as {
            results?: ExaSearchResult[];
        };
        
        if (!Array.isArray(data.results)) {
            throw new Error('Invalid Exa response');
        }
        
        const results = data.results.slice(0, 5).map(result => ({
            title: result.title ?? null,
            url: result.url,
            publishedDate: result.publishedDate ?? null,
            highlights: result.highlights ?? []
        }));

        res.set('Cache-Control', 'no-store');
        res.json({
            claim: claim.trim(),
            results
        });

    } catch (error) {
        console.error('Evidence search failed:', error);

        if (error instanceof Error && error.name === 'TimeoutError') {
            res.status(504).json({
                error: 'Evidence search timed out'
            });
            return;
        }

        res.status(502).json({
            error: 'Failed to retrieve search results'
        });
    }
});

app.listen(port, '0.0.0.0', () => {
    console.log('verification listening on port ' + port);
});
