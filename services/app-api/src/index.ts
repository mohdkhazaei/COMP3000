import express from 'express';

const app = express();
const port = Number(process.env.PORT ?? 3000);

app.disable('x-powered-by');

app.get('/health', (_req, res) => {
    res.json({ service: 'app-api', status: 'ok' });
});

app.listen(port, '0.0.0.0', () => {
    console.log('app-api listening on port ' + port);
});
