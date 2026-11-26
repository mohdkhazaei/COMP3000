import express from 'express';

const app = express();
const port = Number(process.env.PORT ?? 3002);

app.disable('x-powered-by');

app.get('/health', (_req, res) => {
    res.json({ service: 'verification', status: 'ok' });
});

app.listen(port, '0.0.0.0', () => {
    console.log('verification listening on port ' + port);
});
