// Disposable, test-only, SYNTHETIC HTTP fixture. It is NOT CampusCore. Results from it validate tooling only.
import express from 'express';

export function createFixtureApp() {
  const app = express();
  app.disable('x-powered-by');
  app.get('/api/health', (req, res) => res.json({ success: true, message: 'SYNTHETIC FIXTURE (not CampusCore)' }));
  app.post('/api/echo', express.json({ limit: '10kb' }), (req, res) => res.json({ received: req.body ?? null }));
  app.get('/page', (req, res) => {
    res.type('html').send('<!doctype html><title>Synthetic Fixture</title><h1 id="banner">Synthetic infrastructure fixture</h1><button id="b" onclick="document.getElementById(\'out\').textContent=\'clicked\'">Click</button><p id="out"></p>');
  });
  return app;
}

// Listens on an ephemeral loopback port only.
export async function startFixture() {
  const app = createFixtureApp();
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const { port } = server.address();
  return {
    app,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
