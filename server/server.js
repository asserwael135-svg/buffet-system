const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('./config');
const { initDatabase } = require('./initDb');
const { cleanupExpiredSessions } = require('./auth');
const { closePool } = require('./db');
const apiRouter = require('./routes/api');

const app = express();
const ROOT = path.join(__dirname, '..');

// Basic security headers suitable for internal LAN deployment
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.use(express.json({ limit: '1mb' }));

// Health endpoint for server monitoring
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// REST API
app.use('/api', apiRouter);

// Serve uploaded images safely
fs.mkdirSync(config.uploadDir, { recursive: true });
app.use('/uploads', express.static(config.uploadDir, { fallthrough: false, maxAge: '7d' }));

// Serve self-hosted fonts & icons (works completely offline on company LAN)
app.use('/vendor/cairo', express.static(path.join(ROOT, 'node_modules', '@fontsource', 'cairo'), { maxAge: '30d' }));
app.use('/vendor/fontawesome', express.static(path.join(ROOT, 'node_modules', '@fortawesome', 'fontawesome-free'), { maxAge: '30d' }));

// Serve only explicit frontend directories and HTML pages (never server/ or .env)
app.use('/css', express.static(path.join(ROOT, 'css'), { maxAge: '1h' }));
app.use('/js', express.static(path.join(ROOT, 'js'), { maxAge: '1h' }));

app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.get('/home.html', (_req, res) => {
  res.sendFile(path.join(ROOT, 'home.html'));
});

app.use((_req, res) => {
  res.status(404).send('Not Found');
});

async function start() {
  try {
    await initDatabase();
  } catch (err) {
    console.error('[Startup] Failed to connect/initialize SQL Server:', err.message);
    console.error('[Startup] Check your .env DB_SERVER, DB_PORT/DB_INSTANCE, DB_NAME, DB_USER, and DB_PASSWORD settings.');
    process.exit(1);
  }

  // Periodically prune expired sessions from SQL Server
  cleanupExpiredSessions();
  setInterval(cleanupExpiredSessions, 60 * 60 * 1000).unref();

  const server = app.listen(config.port, config.host, () => {
    console.log(`[Server] Buffet Internal App running at http://${config.host}:${config.port}/`);
  });

  const shutdown = async () => {
    console.log('[Server] Shutting down gracefully...');
    server.close(async () => {
      await closePool().catch(() => {});
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
