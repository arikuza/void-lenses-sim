'use strict';
// Zero-dependency static server for local use. Serves files from this folder only.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = fs.realpathSync(__dirname);
const PORT = Number(process.env.PORT) || 5180;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const inside = (file) => file === ROOT || file.startsWith(ROOT + path.sep);

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  }
  let pathname;
  try {
    // Decode by hand: URL parsing would silently normalize "../" away.
    pathname = decodeURIComponent(req.url.split(/[?#]/)[0]);
  } catch {
    return send(res, 400, 'Bad request');
  }
  const parts = pathname.split(/[\\/]/);
  if (pathname.includes('\0') || parts.includes('..')) return send(res, 403, 'Forbidden');
  if (parts.some((p) => p.startsWith('.'))) return send(res, 404, 'Not found');
  const wanted = path.join(ROOT, pathname.endsWith('/') ? pathname + 'index.html' : pathname);

  // realpath also catches symlinks that lead out of the root.
  fs.realpath(wanted, (err, file) => {
    if (err) return send(res, 404, 'Not found');
    if (!inside(file)) return send(res, 403, 'Forbidden');
    fs.readFile(file, (readErr, data) => {
      if (readErr) return send(res, 404, 'Not found');
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      send(res, 200, req.method === 'HEAD' ? undefined : data, {
        'Content-Type': type,
        'Content-Length': data.length,
      });
    });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Void Lenses simulator: http://localhost:${PORT}`);
});
