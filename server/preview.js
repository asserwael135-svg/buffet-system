const path = require('path');
const express = require('express');

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DOCS = path.join(__dirname, '..', 'docs');

app.disable('x-powered-by');
app.use(express.static(DOCS));
app.get('/', (_req, res) => res.sendFile(path.join(DOCS, 'index.html')));

app.listen(PORT, HOST, () => {
  console.log(`[Preview] Demo app running at http://localhost:${PORT}/ (LAN: http://<YOUR-IP>:${PORT}/)`);
});
