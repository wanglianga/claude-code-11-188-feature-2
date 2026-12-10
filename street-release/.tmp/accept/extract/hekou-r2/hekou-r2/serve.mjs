#!/usr/bin/env node
/**
 * 街道公开发行包自带的零依赖静态开站服务器。
 * 用法：node serve.mjs [port] [rootDir]
 *   默认端口 8090，根目录为本脚本所在目录（即发行包根）。
 * 也可以直接用 Python：python3 -m http.server 8090 --bind 127.0.0.1
 * 居民页面使用哈希路由（#/store/<id>），不需要 SPA 回退。
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] || process.env.PORT || 8090);
const ROOT = resolve(process.argv[3] || process.env.PACKAGE_ROOT || here);
const HOST = process.env.HOST || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

function send(res, status, body, contentType) {
  res.writeHead(status, { "Content-Type": contentType || "application/octet-stream", "Cache-Control": "no-store" });
  res.end(body);
}

const server = createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, `http://${HOST}`).pathname);
    let rel = normalize(urlPath).replace(/^[/\\]+/, "");
    let abs = join(ROOT, rel);
    if (!abs.startsWith(ROOT)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    let st = null;
    try {
      st = statSync(abs);
    } catch {
      st = null;
    }
    // 目录请求（含根 /）回退到其中的 index.html；哈希路由不会把 #/... 发到服务器。
    if (st && st.isDirectory()) abs = join(abs, "index.html");
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      // 不存在的路径（例如事故中的 /community-notes.txt）返回真实 404，而不是伪装成首页。
      return send(res, 404, "404 Not Found", "text/plain; charset=utf-8");
    }
    const buf = readFileSync(abs);
    send(res, 200, buf, MIME[extname(abs).toLowerCase()] || "application/octet-stream");
  } catch (error) {
    send(res, 500, String(error?.message || error), "text/plain; charset=utf-8");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`街道发行包已开站：http://${HOST}:${PORT}/ （根目录 ${ROOT}）`);
  console.log("按 Ctrl+C 停止。");
});
