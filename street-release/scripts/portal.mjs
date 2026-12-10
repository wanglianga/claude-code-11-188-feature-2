#!/usr/bin/env node
/**
 * 按街道发行包 · 浏览门户（零依赖）。
 * 服务：
 *   /                      门户首页（两个街道 × 全部不可变发行包 + 台账/验收结论）
 *   /packages/<street>/<release>/...   街道公开包静态文件（可直接开站浏览）
 *   /archives/<file>.tar.gz            领走归档
 *   /ledger/<file>.json                发布台账/核算/领走/重名审计
 *   /reports/<file>                    验收报告与截图
 *   /maintainer/<file>                 维护员专属包（仅本地演示，生产应加门禁）
 *   /api/state                         汇总 JSON
 * 用法：node street-release/scripts/portal.mjs [port]，默认 127.0.0.1:8090（HOST/PORT 可覆盖）。
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DIST_DIR,
  LEDGER_DIR,
  REPORTS_DIR,
  SR_DIR,
  readJson,
} from "./lib.mjs";

const PORT = Number(process.argv[2] || process.env.PORT || 8090);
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
  ".ico": "image/x-icon",
  ".tar.gz": "application/gzip",
  ".gz": "application/gzip",
};

function tryReadJson(p) {
  try {
    return readJson(p);
  } catch {
    return null;
  }
}

function buildState() {
  const ledger = tryReadJson(join(LEDGER_DIR, "release-ledger.json"));
  const accounting = tryReadJson(join(LEDGER_DIR, "prepare-recheck-accounting.json"));
  const pickup = tryReadJson(join(LEDGER_DIR, "pickup-ledger.json"));
  const acceptance = tryReadJson(join(REPORTS_DIR, "street-acceptance-report.json"));
  const audit = tryReadJson(join(LEDGER_DIR, "config-name-audit.json"));
  return { ledger, accounting, pickup, acceptance, audit };
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderIndex(state) {
  const { ledger, accounting, acceptance } = state;
  const releases = ledger?.releases ?? [];
  const streets = new Map();
  for (const r of releases) {
    if (!streets.has(r.streetId)) streets.set(r.streetId, { name: r.streetName, releases: [] });
    streets.get(r.streetId).releases.push(r);
  }
  const verdict = acceptance?.verdict ?? "未运行验收（npm run street:accept）";
  const verdictClass = acceptance?.verdict === "STREET_ACCEPTANCE_PASS" ? "pass" : acceptance ? "fail" : "idle";
  const c = accounting?.counters;

  const cards = [...streets.entries()]
    .map(([sid, s]) => {
      const relCards = s.releases
        .map((r) => {
          const p = r.pins;
          return `
          <article class="card pkg">
            <header><h3>${esc(r.releaseId)}</h3><span class="tag ${r.shippable ? "ok" : "bad"}">${r.shippable ? "可领走 ✓" : "未过闸"}</span></header>
            <p class="muted">${esc(r.scenarioAt)} · ${esc(r.eventId)} · ${esc(r.trigger)}</p>
            <ul class="pins">
              <li>共用界面 <b>${esc(p["shared-ui"].version)}</b>（${esc(p["shared-ui"].approvalId)}）</li>
              <li>共同说明 <b>${esc(p["shared-spec"].revision)}</b>（${esc(p["shared-spec"].approvalId)}）</li>
              <li>辖区内容 <b>${esc(p["street-content"].version)}</b>（${esc(p["street-content"].approvalId)}）</li>
            </ul>
            <p class="meta">${r.fileCount} 文件 · ${r.totalBytes} B · 归档 ${r.archive?.bytes ?? "-"} B · 二维码 ${r.qrCount} 个 · 泄漏命中 ${r.leakScan?.signatureHits?.length ?? "?"}</p>
            <div class="actions">
              <a class="btn primary" href="/packages/${encodeURIComponent(sid)}/${encodeURIComponent(r.releaseId)}/">打开包站点</a>
              <a class="btn" href="/packages/${encodeURIComponent(sid)}/${encodeURIComponent(r.releaseId)}/pack-manifest.json">发布清单</a>
              <a class="btn" href="/packages/${encodeURIComponent(sid)}/${encodeURIComponent(r.releaseId)}/SHA256SUMS">校验和</a>
              <a class="btn" href="/archives/${encodeURIComponent(`${sid}-${r.releaseId}.tar.gz`)}">下载 tar.gz</a>
            </div>
          </article>`;
        })
        .join("\n");
      return `<section class="street"><h2>${esc(s.name)} <span class="sid">${esc(sid)}</span></h2><div class="grid">${relCards}</div></section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>按街道公开发行 · 交付门户</title>
<style>
:root{--ink:#1f2933;--muted:#64748b;--brand:#0f5e8a;--line:#d8e0e8;--bg:#f4f7fa;--ok:#15803d;--bad:#b91c1c}
*{box-sizing:border-box}body{margin:0;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;background:var(--bg);color:var(--ink);line-height:1.6}
header.top{background:linear-gradient(135deg,#0f5e8a,#0b4666);color:#fff;padding:28px 20px}
.wrap{max-width:1180px;margin:0 auto;padding:0 20px}
h1{margin:0 0 6px;font-size:26px}
.sub{opacity:.9;font-size:14px;margin:0}
.verdict{display:inline-block;margin-top:12px;padding:6px 14px;border-radius:999px;font-weight:700;font-size:14px;background:#fff}
.verdict.pass{color:var(--ok)} .verdict.fail{color:var(--bad)} .verdict.idle{color:var(--muted)}
nav.links{display:flex;flex-wrap:wrap;gap:10px;padding:16px 0}
nav.links a{color:var(--brand);background:#fff;border:1px solid var(--line);border-radius:8px;padding:7px 12px;text-decoration:none;font-size:14px}
.stats{display:flex;flex-wrap:wrap;gap:12px;margin:8px 0 20px}
.stat{background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 16px;min-width:150px}
.stat b{display:block;font-size:22px;color:var(--brand)}
.street{margin-bottom:28px}
.street>h2{font-size:20px;border-left:5px solid var(--brand);padding-left:10px}
.sid{font-size:13px;color:var(--muted);font-weight:400}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px}
.card.pkg header{display:flex;justify-content:space-between;align-items:center;gap:8px}
.card h3{margin:0;font-size:17px}
.tag{font-size:12px;font-weight:700;border-radius:999px;padding:2px 10px;white-space:nowrap}
.tag.ok{background:#dcfce7;color:var(--ok)} .tag.bad{background:#fee2e2;color:var(--bad)}
.muted{color:var(--muted);font-size:13px;margin:6px 0}
.meta{font-size:12.5px;color:var(--muted);word-break:break-all}
.pins{list-style:none;margin:8px 0;padding:0;font-size:13.5px}
.pins li{padding:3px 0;border-bottom:1px dashed var(--line)}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.btn{display:inline-block;border:1px solid var(--brand);color:var(--brand);background:#fff;border-radius:8px;padding:6px 12px;font-size:13px;text-decoration:none}
.btn.primary{background:var(--brand);color:#fff}
footer{color:var(--muted);font-size:12.5px;padding:24px 0 48px}
code{background:#eef2f6;padding:1px 5px;border-radius:4px}
</style></head>
<body>
<header class="top"><div class="wrap">
  <h1>维修网点目录 · 按街道公开发行交付门户</h1>
  <p class="sub">两个街道共用同一查询界面与共同营业格式说明；各街道只含本街道批准的公告与电话。每个版本包不可变、可在空目录独立开站。</p>
  <span class="verdict ${verdictClass}">发布验收：${esc(verdict)}</span>
</div></header>
<div class="wrap">
  <nav class="links">
    <a href="/reports/street-acceptance-report.md">📄 发布验收结果（Markdown）</a>
    <a href="/reports/street-acceptance-report.json">验收 JSON</a>
    <a href="/ledger/release-ledger.json">总发布台账</a>
    <a href="/ledger/prepare-recheck-accounting.json">准备/重核核算</a>
    <a href="/ledger/pickup-ledger.json">领走台账</a>
    <a href="/ledger/config-name-audit.json">重名配置审计</a>
    <a href="/reports/交错发包-准备重核与领走记录.md">交错发包核算记录</a>
    <a href="/maintainer/street-maintainer-materials.tar.gz">维护员专属包（不进公开包）</a>
  </nav>
  <div class="stats">
    <div class="stat"><b>${releases.length}</b>不可变街道包</div>
    <div class="stat"><b>${c?.shared?.materialVersions ?? "-"}</b>共同材料准备/重核次数</div>
    <div class="stat"><b>${c?.street?.materialVersions ?? "-"}</b>辖区材料准备/重核次数</div>
    <div class="stat"><b>${accounting?.counters?.cacheReuseSlots ?? "-"}/${accounting?.counters?.pinUsages ?? "-"}</b>材料钉位缓存复用</div>
    <div class="stat"><b>${state.acceptance?.assertionTotals?.total ?? "-"}</b>浏览器断言（失败 ${state.acceptance?.assertionTotals?.failed ?? "-"}）</div>
  </div>
  ${cards || "<p>尚未生成发行包，请先运行 <code>npm run street:timeline</code>。</p>"}
  <footer>
    门户仅为交付索引；每个包目录自包含，拷贝到空目录执行 <code>node serve.mjs 8090</code> 或 <code>python3 -m http.server 8090</code> 即可独立开站。<br/>
    生成时间 ${esc(new Date().toISOString())}。
  </footer>
</div></body></html>`;
}

function serveFile(res, abs) {
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found");
    return;
  }
  const ext = extname(abs).toLowerCase();
  const type = ext === ".gz" && abs.endsWith(".tar.gz") ? MIME[".tar.gz"] : MIME[ext] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store", "Content-Length": statSync(abs).size });
  res.end(readFileSync(abs));
}

const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const p = decodeURIComponent(url.pathname);
    if (p === "/" || p === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderIndex(buildState()));
      return;
    }
    if (p === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(buildState(), null, 2));
      return;
    }
    const routes = [
      ["/packages/", resolve(DIST_DIR, "streets")],
      ["/archives/", DIST_DIR && resolve(DIST_DIR, "archives")],
      ["/ledger/", LEDGER_DIR],
      ["/reports/", REPORTS_DIR],
      ["/maintainer/", resolve(DIST_DIR, "maintainer")],
    ];
    for (const [prefix, root] of routes) {
      if (p.startsWith(prefix)) {
        const rel = normalize(p.slice(prefix.length)).replace(/^[/\\]+/, "");
        const abs = join(root, rel);
        if (!abs.startsWith(root)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        // 目录请求回退 index.html（包站点）。
        if (existsSync(abs) && statSync(abs).isDirectory()) {
          serveFile(res, join(abs, "index.html"));
          return;
        }
        serveFile(res, abs);
        return;
      }
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found");
  } catch (e) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(String(e?.stack || e));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`街道发行交付门户：http://${HOST}:${PORT}/`);
  console.log(`包目录：${resolve(DIST_DIR, "streets")}`);
});
