import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '0.0.0.0';
const UPSTREAM_HOST = 'tkjs.buct.edu.cn';
const UPSTREAM_ORIGIN = `https://${UPSTREAM_HOST}`;

const MIME_TYPES = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const STRIP_RESPONSE_HEADERS = new Set([
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
  'x-frame-options',
  'reporting-endpoints',
  'report-to',
  'nel',
]);

/**
 * 将上游 Set-Cookie 改写为可在 http://localhost 下正常存储的格式
 */
function rewriteSetCookie(cookies) {
  if (!cookies) return undefined;
  const list = Array.isArray(cookies) ? cookies : [cookies];
  return list.map((cookie) =>
    cookie
      .replace(/;\s*Domain=[^;]+/gi, '')
      .replace(/;\s*Secure/gi, '')
      .replace(/;\s*SameSite=None/gi, '; SameSite=Lax')
  );
}

/**
 * 提供 /__demo/* 本地静态文件（注入脚本、样式、Mock 数据）
 */
function serveDemoAsset(reqPath, res) {
  let decoded = '';
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request path');
    return;
  }
  const rel = decoded.replace(/^\/__demo\/?/, '');
  const safePath = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (
    !fullPath.startsWith(PUBLIC_DIR + path.sep) ||
    !fs.existsSync(fullPath) ||
    fs.statSync(fullPath).isDirectory()
  ) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Demo asset not found');
    return;
  }

  const ext = path.extname(fullPath);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(fullPath).pipe(res);
}

/**
 * 向 HTML 响应注入本地 Demo 样式与脚本
 */
function injectDemoHtml(html) {
  const snippet = [
    '<!-- Visual BUCT Local Demo Injection -->',
    '<link rel="stylesheet" href="/__demo/inject.css">',
    '<script defer src="/__demo/square-data.js"></script>',
    '<script defer src="/__demo/inject.js"></script>',
  ].join('\n');

  const closeBodyIdx = html.toLowerCase().lastIndexOf('</body>');
  if (closeBodyIdx !== -1) {
    return `${html.slice(0, closeBodyIdx)}${snippet}\n${html.slice(closeBodyIdx)}`;
  }
  return `${html}\n${snippet}`;
}

function proxyRequest(req, res) {
  const reqUrl = req.url || '/';

  // 1. 优先拦截本地 /__demo/* 资源
  if (reqUrl.startsWith('/__demo/')) {
    serveDemoAsset(reqUrl.split('?')[0], res);
    return;
  }

  // 2. 构造转发到上游的请求头
  const headers = { ...req.headers };
  headers.host = UPSTREAM_HOST;
  headers.origin = UPSTREAM_ORIGIN;
  if (headers.referer) {
    headers.referer = headers.referer.replace(/^https?:\/\/[^/]+/i, UPSTREAM_ORIGIN);
  }

  // 对非 API / 非静态资源请求（大概率返回 HTML），要求上游返回未压缩文本以便直接注入
  const mightBeHtml =
    !reqUrl.startsWith('/api/') &&
    !reqUrl.startsWith('/assets/') &&
    !/\.(js|css|png|jpe?g|webp|gif|svg|ico|woff2?|ttf)(\?|$)/i.test(reqUrl);
  if (mightBeHtml) {
    delete headers['accept-encoding'];
  }

  const proxyReq = https.request(
    {
      hostname: UPSTREAM_HOST,
      port: 443,
      path: reqUrl,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      const contentType = String(proxyRes.headers['content-type'] || '');
      const isHtml = contentType.includes('text/html');

      const outHeaders = {};
      for (const [k, v] of Object.entries(proxyRes.headers)) {
        const lower = k.toLowerCase();
        if (STRIP_RESPONSE_HEADERS.has(lower)) continue;
        if (lower === 'set-cookie') {
          outHeaders[k] = rewriteSetCookie(v);
          continue;
        }
        if (lower === 'location' && typeof v === 'string') {
          const localOrigin = `http://${req.headers.host || `localhost:${PORT}`}`;
          outHeaders[k] = v.replace(UPSTREAM_ORIGIN, localOrigin);
          continue;
        }
        outHeaders[k] = v;
      }

      if (isHtml && !proxyRes.headers['content-encoding']) {
        delete outHeaders['content-length'];
        delete outHeaders['content-encoding'];

        const chunks = [];
        proxyRes.on('data', (chunk) => chunks.push(chunk));
        proxyRes.on('end', () => {
          const rawHtml = Buffer.concat(chunks).toString('utf-8');
          const injected = injectDemoHtml(rawHtml);
          const body = Buffer.from(injected, 'utf-8');
          outHeaders['content-length'] = String(body.length);
          outHeaders['cache-control'] = 'no-store';
          res.writeHead(proxyRes.statusCode || 200, outHeaders);
          res.end(body);
        });
        return;
      }

      res.writeHead(proxyRes.statusCode || 200, outHeaders);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    console.error(`[proxy error] ${req.method} ${reqUrl}:`, err.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end(`Upstream proxy error: ${err.message}`);
  });

  req.pipe(proxyReq);
}

const server = http.createServer(proxyRequest);

server.listen(PORT, HOST, () => {
  console.log(`\n  Visual BUCT 本地反代 Demo 已启动:`);
  console.log(`  - 本机访问: http://localhost:${PORT}`);
  console.log(`  - 上游目标: ${UPSTREAM_ORIGIN}`);
  console.log(`  - 注入目录: ${PUBLIC_DIR}\n`);
});
