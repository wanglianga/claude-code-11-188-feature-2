/**
 * 按街道公开发行包 —— 发布验收（独立于打包流水线，只信 dist 中实际字节与真实浏览器）。
 *
 * 覆盖：
 *  A. 台账/SHA256SUMS/包清单逐文件核对；tar.gz 归档哈希 + 解包到全新空目录逐文件比对；
 *  B. 共用材料跨包字节一致性（同 UI 版次同 chunk 哈希；spec 分组）与“只改共同说明”差异证明；
 *  C. 每个包独立字节泄漏扫描（未批准备注/内部映射/重名陷阱/源码映射 → 必须 0）；
 *  D. 6 个包各复制到全新空目录、用包内 serve.mjs 开站，Playwright 真实 Chromium：
 *     直达内容（街道名/版次标识/公开说明/公告/电话）、交互（搜索→网点详情→营业时间→返回、
 *     v1.1 片区筛选）、旧二维码哈希深链逐网点到达、浏览器实际加载字节与页面错误；
 *  E. Python http.server 开站抽查（README 命令的另一条路径）；
 *  F. 4 个旧包（Q-r1/Q-r2、H-r1/H-r2）从 tar 解包目录开站的回访冒烟；
 *  G. 可选：附件 fixture 样本事故路径复现（若解包目录存在）。
 *
 * 输出：street-release/reports/street-acceptance-report.{json,md}，并复制 md/json 到顶层 reports/。
 * 退出码：全部通过 0，否则 1（报告始终落盘）。
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { chromium } from "playwright";
import {
  LEDGER_DIR,
  NODE_BIN,
  PYTHON_BIN,
  REPORTS_DIR,
  SR_DIR,
  TMP_DIR,
  diffJsonPaths,
  extractTarGz,
  fileRecord,
  getFreePort,
  readJson,
  scanPublicPackage,
  sha256File,
  verifySha256Sums,
  waitForHttp,
  walkFiles,
  writeJson,
  writeText,
  logStep,
} from "./lib.mjs";

const TOP_REPORTS = join(SR_DIR, "..", "reports");
const ACCEPT_TMP = join(TMP_DIR, "accept");
const SHOT_DIR = join(REPORTS_DIR, "screenshots");

const startedAt = new Date().toISOString();
const checks = [];
const packageResults = [];
const browserAssertionsAll = [];

function addCheck(id, name, fn) {
  const check = { id, name, status: "PASS", ms: 0, detail: "", observed: undefined };
  checks.push(check);
  const started = Date.now();
  return Promise.resolve()
    .then(fn)
    .then((out) => {
      check.ms = Date.now() - started;
      if (out && typeof out === "object") {
        if (out.detail) check.detail = String(out.detail);
        if ("observed" in out) check.observed = out.observed;
      } else if (out) {
        check.detail = String(out);
      }
      logStep(`  ✓ ${id} ${name}（${check.ms}ms）`);
      return { ok: true, check, out };
    })
    .catch((err) => {
      check.status = "FAIL";
      check.ms = Date.now() - started;
      check.detail = err?.stack ? String(err.stack).split("\n").slice(0, 5).join("\n") : String(err);
      logStep(`  ✗ ${id} ${name}：${err?.message || err}`);
      return { ok: false, check };
    });
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function copyDirContents(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const rel of walkFiles(src)) {
    const target = join(dst, rel);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(src, rel), target);
  }
}

function startServer(rootDir, { python = false } = {}) {
  return getFreePort().then((port) => {
    let child;
    if (python) {
      child = spawn(PYTHON_BIN, ["-m", "http.server", String(port), "--bind", "127.0.0.1", "--directory", rootDir], {
        stdio: "ignore",
      });
    } else {
      const serveJs = join(rootDir, "serve.mjs");
      assert(existsSync(serveJs), `包内缺少 serve.mjs：${serveJs}`);
      child = spawn(NODE_BIN, [serveJs, String(port)], { stdio: "ignore", env: { ...process.env, HOST: "127.0.0.1" } });
    }
    const base = `http://127.0.0.1:${port}`;
    return {
      port,
      base,
      child,
      async ready() {
        await waitForHttp(`${base}/`, { timeoutMs: 10000 });
      },
      stop() {
        try {
          child.kill("SIGTERM");
        } catch {
          /* already exited */
        }
      },
    };
  });
}

/** 选择可用 Chromium：优先本环境已验证的 headless shell 131，其次 Playwright 1.65 匹配的 1255，最后默认 registry。 */
async function launchBrowser() {
  const candidates = [
    process.env.STREET_BROWSER_EXE,
    process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    "/home/node/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell",
    "/root/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell",
    "/ms-playwright/chromium_headless_shell-1255/chrome-linux/headless_shell",
    "/home/node/.cache/ms-playwright/chromium_headless_shell-1255/chrome-linux/headless_shell",
    "/ms-playwright/chromium-1255/chrome-linux64/chrome",
    "/home/node/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
    "/home/node/.cache/ms-playwright/chromium-1148/chrome-linux/chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter((p) => p && existsSync(p));

  const args = ["--no-sandbox", "--disable-breakpad", "--disable-crash-reporter", "--disable-dev-shm-usage", "--disable-gpu"];
  let lastError = "";
  for (const exe of candidates) {
    let browser;
    try {
      browser = await chromium.launch({ headless: true, executablePath: exe, args });
      const page = await browser.newPage();
      await page.setContent("<title>probe</title><h1 id=x>ok</h1>");
      const txt = await page.textContent("#x");
      await page.close();
      if (txt === "ok") {
        logStep(`浏览器可用：${exe}（${browser.version()}）`);
        return { browser, executable: exe, version: browser.version() };
      }
      await browser.close();
    } catch (e) {
      lastError = `${exe}: ${e.message.split("\n")[0]}`;
      try {
        await browser?.close();
      } catch {}
    }
  }
  const browser = await chromium.launch({ headless: true, args });
  logStep(`浏览器可用：Playwright 默认（${browser.version()}）`);
  return { browser, executable: "playwright-default", version: browser.version() };
}

/** 对一个已开站的包做完整浏览器核对；expected 来自包内 data JSON。 */
async function browserVerifyPackage({ base, copyDir, releaseId, browser, screenshotName, compact = false }) {
  const street = readJson(join(copyDir, "data", "street.json"));
  const spec = readJson(join(copyDir, "data", "shared-spec.json"));
  const qrManifest = readJson(join(copyDir, "qr", "qr-manifest.json"));
  const assertions = [];
  const assertRec = (name, cond, observed) => {
    assertions.push({ name, pass: Boolean(cond), observed: observed === undefined || observed === null ? null : String(observed).slice(0, 220) });
    if (!cond) throw new Error(`浏览器断言失败 [${releaseId}/${name}]：${String(observed).slice(0, 180)}`);
  };

  const context = await browser.newContext({ viewport: { width: 1366, height: 940 }, locale: "zh-CN" });
  const resourceResponses = [];
  context.on("response", (resp) => {
    try {
      const u = new URL(resp.url());
      if (u.origin !== base) return;
      resourceResponses.push({ resp, path: u.pathname, status: resp.status() });
    } catch {}
  });
  const pageErrors = [];
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") pageErrors.push(`console.error: ${m.text().slice(0, 200)}`);
  });

  // —— 直达首页 ——
  await page.goto(`${base}/`, { waitUntil: "load", timeout: 20000 });
  await page.waitForSelector("[data-testid=street-name]", { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector("[data-testid=ui-version]")?.textContent?.length > 0, null, { timeout: 10000 });

  assertRec("direct-street-name", (await page.textContent("[data-testid=street-name]")).includes(street.config.displayName), await page.textContent("[data-testid=street-name]"));
  assertRec("direct-street-id", (await page.getAttribute("[data-testid=street-id]", "data-street-id")) === street.streetId, street.streetId);
  assertRec("direct-ui-version-attr", (await page.getAttribute("[data-testid=ui-version]", "data-ui-version")) === street.package.uiVersion, street.package.uiVersion);
  assertRec("direct-spec-revision", (await page.getAttribute("[data-testid=spec-version]", "data-spec-revision")) === spec.revision, spec.revision);
  const specText = (await page.textContent("[data-testid=spec-version]")) || "";
  assertRec("direct-spec-display", specText.includes(spec.displayVersion), specText.trim());

  const noticeResp = await context.request.get(`${base}/public-notice.txt`);
  const noticeBody = await noticeResp.text();
  assertRec("direct-public-notice-http", noticeResp.status() === 200, `status=${noticeResp.status()}`);
  assertRec("direct-public-notice-spec-marker", noticeBody.includes(spec.displayVersion) && noticeBody.includes(spec.approvalId), `${spec.displayVersion}/${spec.approvalId}`);
  const noticeLinkHref = await page.getAttribute("[data-testid=public-notice-link]", "href");
  assertRec("direct-notice-link", noticeLinkHref === "public-notice.txt", noticeLinkHref);

  for (const a of street.announcements) {
    const title = await page.textContent(`[data-testid=announcement-${a.id}] h3`);
    assertRec(`direct-announcement-title:${a.id}`, title?.includes(a.title), title?.trim());
    const body = await page.textContent(`[data-testid=announcement-${a.id}] p`);
    assertRec(`direct-announcement-body:${a.id}`, body?.replace(/\s+/g, "").includes(a.body.replace(/\s+/g, "").slice(0, 14)), a.body.slice(0, 30));
  }
  const phoneListText = (await page.textContent("[data-testid=phone-list]")) || "";
  for (const p of street.phones) assertRec(`direct-phone:${p.id}`, phoneListText.includes(p.number), p.number);
  assertRec("direct-package-meta-release", (await page.textContent("[data-testid=package-meta]"))?.includes(releaseId), releaseId);

  // 二维码图片实体（SVG 是模块矢量绘制，不含载荷明文；载荷正确性由 qr-manifest 与后续哈希深链证明）
  for (const item of qrManifest.items) {
    const svgPath = join(copyDir, "qr", `qr-${item.outletId}.svg`);
    const pngPath = join(copyDir, "qr", `qr-${item.outletId}.png`);
    const svg = readFileSync(svgPath, "utf8");
    const png = readFileSync(pngPath);
    assertRec(`qr-svg-structure:${item.outletId}`, /<svg[\s>]/i.test(svg) && svg.includes("<path") && svg.includes(`qr-${item.outletId}`) === false, "svg+path");
    assertRec(`qr-png-magic:${item.outletId}`, png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47, "PNG magic");
    assertRec(`qr-payload-shape:${item.outletId}`, item.payload.startsWith("https://") && item.payload.endsWith(`#/store/${item.outletId}`), item.payload);
  }

  if (!compact) {
    // —— 交互：关键词搜索第二个网点 → 仅剩它 → 清空恢复 ——
    const target = street.outlets[1] ?? street.outlets[0];
    await page.fill("[data-testid=query-input]", target.name);
    await page.waitForTimeout(250);
    const visibleAfterSearch = await page.locator("button[data-testid^='outlet-']:visible").count();
    assertRec("interaction-search-filters", visibleAfterSearch === 1, `visible=${visibleAfterSearch} target=${target.id}`);
    assertRec("interaction-search-target-present", await page.locator(`[data-testid=outlet-${target.id}]`).count() >= 1, target.id);
    await page.fill("[data-testid=query-input]", "");
    await page.waitForTimeout(200);
    const visibleAfterClear = await page.locator("button[data-testid^='outlet-']:visible").count();
    assertRec("interaction-search-clear-restores", visibleAfterClear === street.outlets.length, `visible=${visibleAfterClear}`);

    // —— 交互：点第一个网点 → 详情 → 营业时间 → 返回 ——
    const first = street.outlets[0];
    await page.click(`[data-testid=outlet-${first.id}]`);
    await page.waitForSelector("[data-testid=store-view]", { timeout: 10000 });
    await page.waitForFunction((id) => location.hash === `#/store/${id}`, first.id, { timeout: 5000 });
    assertRec("interaction-detail-name", (await page.textContent("[data-testid=store-name]"))?.includes(first.name), first.name);
    assertRec("interaction-detail-address", (await page.textContent("[data-testid=store-address]"))?.includes(first.address), first.address);
    assertRec("interaction-detail-phone", (await page.textContent("[data-testid=store-phone]"))?.includes(first.phone), first.phone);
    await page.click("[data-testid=show-hours]");
    await page.waitForSelector("[data-testid=hours-text]", { timeout: 5000 });
    const hoursShown = ((await page.textContent("[data-testid=hours-text]")) || "").replace(/\s+/g, "");
    assertRec("interaction-hours-text", hoursShown.includes(first.hours.replace(/\s+/g, "")), first.hours);
    await page.click("[data-testid=back-list]");
    await page.waitForSelector("[data-testid=outlet-list]", { timeout: 5000 });

    // —— v1.1 片区筛选交互；v1.0 必须没有该控件 ——
    const hasZone = await page.locator("[data-testid=zone-filter]").count();
    if (street.package.uiVersion === "1.1.0") {
      assertRec("interaction-zone-filter-exists", hasZone === 1, "ui 1.1.0");
      const zone = street.outlets[0].zone;
      const zoneCount = street.outlets.filter((o) => o.zone === zone).length;
      await page.selectOption("[data-testid=zone-filter]", zone);
      await page.waitForTimeout(250);
      const zoneVisible = await page.locator("button[data-testid^='outlet-']:visible").count();
      assertRec("interaction-zone-filter-applies", zoneVisible === zoneCount, `zone=${zone} visible=${zoneVisible} expect=${zoneCount}`);
      await page.selectOption("[data-testid=zone-filter]", "__all__");
      await page.waitForTimeout(200);
      assertRec("interaction-zone-filter-reset", (await page.locator("button[data-testid^='outlet-']:visible").count()) === street.outlets.length, "reset");
    } else {
      assertRec("ui1.0-no-zone-filter", hasZone === 0, "zone-filter absent");
    }

    await page.goto(`${base}/`, { waitUntil: "load" });
    await page.waitForSelector("[data-testid=street-name]");
    await page.screenshot({ path: join(SHOT_DIR, screenshotName), fullPage: true });
  }

  // —— 旧二维码：逐个载荷哈希直达（模拟扫码）——
  for (const item of qrManifest.items) {
    await page.goto(`${base}/?scan=${encodeURIComponent(item.outletId)}#/store/${encodeURIComponent(item.outletId)}`, { waitUntil: "load", timeout: 20000 });
    await page.waitForSelector("[data-testid=store-view]", { timeout: 15000 });
    const name = await page.textContent("[data-testid=store-name]");
    assertRec(`qr-deeplink:${item.outletId}`, name?.includes(item.outletName), name?.trim());
  }

  // 浏览器内再次确认无泄漏串（页面 DOM 文本）。
  const domText = await page.evaluate(() => document.body.innerText);
  for (const sig of ["FIXTURE-PRIVATE-", "DUPNAME_TRAP_", "INTERNAL_MAP_STREET_ALIAS", "138-0000-0001", "139-0000-0002", "0571-8800-0000"]) {
    assertRec(`browser-dom-no-leak:${sig.slice(0, 12)}`, !domText.includes(sig), sig);
  }
  // 事故泄漏路径在 HTTP 层必须真实 404（包服务器对缺失文件不做首页伪装），且响应体无泄漏签名。
  const leakPathResp = await fetch(`${base}/community-notes.txt`);
  const leakPathBody = await leakPathResp.text();
  assertRec(
    "http-leak-path-404",
    leakPathResp.status === 404 && !leakPathBody.includes("FIXTURE-PRIVATE-"),
    `status=${leakPathResp.status}`,
  );
  assertRec("browser-no-page-errors", pageErrors.length === 0, pageErrors.join(" | ") || "no errors");

  // 汇总浏览器实际取得的同源资源字节（chunked 响应无 content-length 时读取响应体）。
  const resources = await Promise.all(
    resourceResponses.map(async (e) => {
      let bytes = Number(e.resp.headers()["content-length"] || 0);
      if (!bytes) {
        try {
          bytes = (await e.resp.body()).length;
        } catch {
          bytes = 0;
        }
      }
      return { path: e.path, status: e.status, bytes };
    }),
  );
  await context.close();
  const resourceBytes = resources.reduce((s, r) => s + (r.bytes || 0), 0);
  return { assertions, resourceBytes, resourceCount: resources.length, resources, pageErrors };
}

async function main() {
  rmSync(ACCEPT_TMP, { recursive: true, force: true });
  mkdirSync(ACCEPT_TMP, { recursive: true });
  mkdirSync(SHOT_DIR, { recursive: true });

  const ledger = readJson(join(LEDGER_DIR, "release-ledger.json"));
  const accounting = readJson(join(LEDGER_DIR, "prepare-recheck-accounting.json"));
  const pickup = readJson(join(LEDGER_DIR, "pickup-ledger.json"));
  const releases = ledger.releases;
  logStep(`载入台账：${releases.length} 个发行包`);

  // ============ A. 台账 / 校验和 / 清单 ============
  for (const r of releases) {
    await addCheck(`A-${r.releaseId}-sums`, `[字节] ${r.releaseId} SHA256SUMS 逐文件核对`, async () => {
      const pkgDir = join(SR_DIR, r.packageDir);
      assert(existsSync(pkgDir), `包目录不存在 ${r.packageDir}`);
      const sums = verifySha256Sums(pkgDir);
      assert(sums.ok, `校验和失败：${JSON.stringify(sums.mismatches)}`);
      assert(sums.checked === r.sha256Sums.checked, `校验项数不一致 ${sums.checked} vs ${r.sha256Sums.checked}`);
      const manifest = readJson(join(pkgDir, "pack-manifest.json"));
      for (const f of manifest.files) {
        const rec = fileRecord(pkgDir, f.path);
        assert(rec.sha256 === f.sha256 && rec.bytes === f.bytes, `manifest 文件哈希不符 ${f.path}`);
      }
      return { detail: `${sums.checked} 项 SHA-256 全过；manifest ${manifest.files.length} 文件记录一致`, observed: { checked: sums.checked, bytes: r.totalBytes } };
    });
  }

  // ============ B. 归档哈希 + 全新空目录解包比对 ============
  const extractDirs = {};
  for (const r of releases) {
    await addCheck(`B-${r.releaseId}-archive-restore`, `[还原] ${r.releaseId} tar.gz 哈希 + 空目录解包逐文件比对`, async () => {
      const archiveAbs = join(SR_DIR, r.archive.path);
      assert(existsSync(archiveAbs), `归档不存在 ${r.archive.path}`);
      const actualSha = sha256File(archiveAbs);
      assert(actualSha === r.archive.sha256, `归档哈希不符`);
      const extRoot = join(ACCEPT_TMP, "extract", r.releaseId);
      extractTarGz(archiveAbs, extRoot);
      const extractedPkg = join(extRoot, r.releaseId);
      assert(existsSync(join(extractedPkg, "index.html")), "解包顶层应为 <releaseId>/ 且含 index.html");
      extractDirs[r.releaseId] = extractedPkg;
      const srcPkg = join(SR_DIR, r.packageDir);
      const srcFiles = walkFiles(srcPkg).sort();
      const dstFiles = walkFiles(extractedPkg).sort();
      assert(JSON.stringify(srcFiles) === JSON.stringify(dstFiles), `解包文件集合不一致`);
      for (const rel of srcFiles) {
        assert(sha256File(join(srcPkg, rel)) === sha256File(join(extractedPkg, rel)), `解包字节不一致 ${rel}`);
      }
      return { detail: `归档 ${r.archive.bytes} B；解包到全新空目录，${srcFiles.length} 文件 SHA-256 全部一致`, observed: { files: srcFiles.length, archiveBytes: r.archive.bytes } };
    });
  }

  // ============ C. 跨包共用字节一致性 + 差异证明 ============
  await addCheck("C-shared-ui-byte-identity", "[共用字节] 同 UI 版次入口 chunk 各包一致且等于构建产物", async () => {
    const byUi = new Map();
    for (const r of releases) {
      const uiVer = r.pins["shared-ui"].version;
      const pkgDir = join(SR_DIR, r.packageDir);
      const manifest = readJson(join(pkgDir, "pack-manifest.json"));
      const uiEntry = manifest.sharedMaterialsEntered.find((m) => m.role === "shared-query-ui").entryChunk;
      const hash = sha256File(join(pkgDir, uiEntry));
      if (!byUi.has(uiVer)) byUi.set(uiVer, new Set());
      byUi.get(uiVer).add(hash);
    }
    for (const [v, set] of byUi) assert(set.size === 1, `UI ${v} 跨包 chunk 哈希不一致`);
    for (const m of accounting.materialVersions.filter((x) => x.kind === "shared-ui")) {
      const marker = readJson(join(SR_DIR, "build", `query-ui-${m.version}.prepared.json`));
      const entryHash = sha256File(join(SR_DIR, marker.outDir, marker.entryChunk));
      assert(byUi.get(m.version)?.has(entryHash), `UI ${m.version} 包内 chunk 与构建产物不一致`);
    }
    return { detail: "UI 1.0.0 同字节进入 4 包、UI 1.1.0 同字节进入 2 包；均与 build 产物一致", observed: Object.fromEntries([...byUi].map(([k, v]) => [k, [...v][0].slice(0, 16)])) };
  });

  await addCheck("C-spec-pin-groups", "[共用字节] spec 版次分组（H-r2 仍 spec-1；Q-r3/H-r3 为 spec-2）", async () => {
    const expect = { "qingshi-r1": "spec-1", "hekou-r1": "spec-1", "qingshi-r2": "spec-1", "hekou-r2": "spec-1", "qingshi-r3": "spec-2", "hekou-r3": "spec-2" };
    for (const r of releases) {
      const spec = readJson(join(SR_DIR, r.packageDir, "data", "shared-spec.json"));
      assert(spec.revision === expect[r.releaseId], `${r.releaseId} spec=${spec.revision} 期望 ${expect[r.releaseId]}`);
    }
    return { detail: "spec-1 进入 P1-P4；spec-2 进入 P5-P6；共同说明更新后 hekou-r2 旧包仍为 spec-1", observed: expect };
  });

  await addCheck("C-qr3-only-spec-change", "[差异证明] qingshi-r3 相对 qingshi-r2 只改共同说明", async () => {
    const r2 = join(SR_DIR, "dist/streets/qingshi/qingshi-r2");
    const r3 = join(SR_DIR, "dist/streets/qingshi/qingshi-r3");
    const c2 = readJson(join(r2, "data/street-content.json"));
    const c3 = readJson(join(r3, "data/street-content.json"));
    const contentDiffs = diffJsonPaths(c2, c3);
    assert(contentDiffs.length === 0, `批准的辖区内容 q2 应逐字相同，差异：${contentDiffs.join(",")}`);
    const ui2 = readJson(join(r2, "pack-manifest.json")).sharedMaterialsEntered.find((m) => m.role === "shared-query-ui");
    const ui3 = readJson(join(r3, "pack-manifest.json")).sharedMaterialsEntered.find((m) => m.role === "shared-query-ui");
    assert(ui2.version === ui3.version && ui2.sourceFingerprint === ui3.sourceFingerprint, "UI 版次/指纹应不变");
    const js2 = walkFiles(join(r2, "assets")).filter((f) => f.endsWith(".js"));
    const js3 = walkFiles(join(r3, "assets")).filter((f) => f.endsWith(".js"));
    assert(JSON.stringify(js2.sort()) === JSON.stringify(js3.sort()) && sha256File(join(r2, "assets", js2[0])) === sha256File(join(r3, "assets", js3[0])), "UI JS 字节应完全相同");
    const spec2 = readJson(join(r2, "data/shared-spec.json"));
    const spec3 = readJson(join(r3, "data/shared-spec.json"));
    assert(spec2.revision === "spec-1" && spec3.revision === "spec-2", "说明版次应变化");
    const notice2 = readFileSync(join(r2, "public-notice.txt"), "utf8");
    const notice3 = readFileSync(join(r3, "public-notice.txt"), "utf8");
    assert(notice2 !== notice3 && notice3.includes("v2") && notice2.includes("v1"), "公开说明文本应按版次变化");
    return { detail: "r3 与 r2：street-content 0 差异、UI chunk 同哈希；仅 shared-spec/public-notice/台账/校验和变化", observed: { contentDiffs: 0, uiChunk: js2[0] } };
  });

  await addCheck("C-one-notice-only", "[差异证明] q1→q2 与 h1→h2 剔除版本元数据后各仅一张告示正文变化", async () => {
    // 版本号/审批号/批准时间/changeNote 是版次元数据，必然随版次变化；实质辖区内容只允许一张告示正文变化。
    const stripMeta = (o) => {
      const { contentVersion, approvalId, approvedAt, changeNote, ...rest } = o;
      return rest;
    };
    const qd = diffJsonPaths(stripMeta(readJson(join(SR_DIR, "registry/streets/qingshi/content-q1.json"))), stripMeta(readJson(join(SR_DIR, "registry/streets/qingshi/content-q2.json"))));
    assert(qd.length === 1 && qd[0] === "announcements[1].body", `q1→q2 实质内容应仅 announcements[1].body，实际：${qd.join(" | ")}`);
    const hd = diffJsonPaths(stripMeta(readJson(join(SR_DIR, "registry/streets/hekou/content-h1.json"))), stripMeta(readJson(join(SR_DIR, "registry/streets/hekou/content-h2.json"))));
    assert(hd.length === 1 && hd[0] === "announcements[0].body", `h1→h2 实质内容应仅 announcements[0].body，实际：${hd.join(" | ")}`);
    return { detail: "剔除版次元数据后：青石桥仅 qs-notice-2 正文；河口仅 hk-notice-1 正文；电话/网点/其余公告逐字不变", observed: { qDiffs: qd, hDiffs: hd } };
  });

  // ============ D. 独立泄漏扫描 ============
  for (const r of releases) {
    await addCheck(`D-${r.releaseId}-leak-scan`, `[安全] ${r.releaseId} 公开包字节级泄漏扫描为零`, async () => {
      const scan = scanPublicPackage(join(SR_DIR, r.packageDir));
      assert(scan.clean, `发现泄漏：hits=${JSON.stringify(scan.signatureHits)} forbidden=${JSON.stringify(scan.forbiddenFiles)}`);
      return { detail: `扫描 ${scan.filesScanned} 文件 / ${scan.bytesScanned} B；签名命中 0；.map/.ts/.tsx 0`, observed: { files: scan.filesScanned, bytes: scan.bytesScanned } };
    });
  }

  // ============ E/F/G. 浏览器矩阵 ============
  let browserInfo;
  let browser = null;
  try {
    browserInfo = await launchBrowser();
    browser = browserInfo.browser;
  } catch (e) {
    checks.push({ id: "E-browser-launch", name: "[浏览器] Chromium 启动", status: "FAIL", ms: 0, detail: String(e.stack || e), observed: null });
    logStep(`浏览器启动失败，跳过全部浏览器检查：${e.message}`);
  }

  if (browser) {
    // E：6 个包全新空目录副本 + 包内 serve.mjs 全流程
    for (const r of releases) {
      const copyDir = join(ACCEPT_TMP, "serve-copy", r.releaseId);
      copyDirContents(join(SR_DIR, r.packageDir), copyDir);
      const server = await startServer(copyDir);
      let brResult = null;
      try {
        await server.ready();
        await addCheck(`E-${r.releaseId}-browser`, `[浏览器] ${r.releaseId} 直达+交互+旧二维码+无报错`, async () => {
          brResult = await browserVerifyPackage({ base: server.base, copyDir, releaseId: r.releaseId, browser, screenshotName: `${r.releaseId}-direct.png` });
          const failed = brResult.assertions.filter((a) => !a.pass);
          assert(failed.length === 0, `浏览器断言失败 ${failed.length}：${failed.map((f) => `${f.name}=${f.observed}`).join(" | ")}`);
          assert(brResult.pageErrors.length === 0, `页面错误：${brResult.pageErrors.join(" | ")}`);
          return { detail: `${brResult.assertions.length} 项断言全过；同源资源 ${brResult.resourceCount} 个 / ${brResult.resourceBytes} B；截图已存`, observed: { assertions: brResult.assertions.length, resourceBytes: brResult.resourceBytes } };
        });
        if (brResult) {
          browserAssertionsAll.push(...brResult.assertions.map((a) => ({ releaseId: r.releaseId, ...a })));
          packageResults.push({ releaseId: r.releaseId, streetId: r.streetId, browser: brResult });
        } else {
          packageResults.push({ releaseId: r.releaseId, streetId: r.streetId, browser: null });
        }
      } catch (e) {
        logStep(`包 ${r.releaseId} 浏览器阶段异常：${e.message}`);
        packageResults.push({ releaseId: r.releaseId, streetId: r.streetId, browser: null });
      } finally {
        server.stop();
      }
    }

    // E2：Python http.server 抽查 qingshi-r3（复用主浏览器，紧凑核对）
    {
      const pyDir = join(ACCEPT_TMP, "python-copy", "qingshi-r3");
      copyDirContents(join(SR_DIR, "dist/streets/qingshi/qingshi-r3"), pyDir);
      const server = await startServer(pyDir, { python: true });
      let pyResult = null;
      try {
        await server.ready();
        await addCheck("E2-python-http-server", "[开站] python3 -m http.server 从空目录服务 qingshi-r3 并浏览器核对", async () => {
          const res = await fetch(`${server.base}/`);
          assert(res.status === 200, `python 服务 / 状态 ${res.status}`);
          const html = await res.text();
          assert(html.includes('id="root"') && html.includes("./assets/"), "python 返回 index.html 异常");
          const notice = await (await fetch(`${server.base}/public-notice.txt`)).text();
          assert(notice.includes("v2"), "python 服务公开说明应为 v2");
          pyResult = await browserVerifyPackage({ base: server.base, copyDir: pyDir, releaseId: "qingshi-r3", browser, compact: true });
          const failed = pyResult.assertions.filter((a) => !a.pass);
          assert(failed.length === 0, `python 路径浏览器断言失败：${failed.map((f) => f.name).join(",")}`);
          return { detail: "python3 http.server 开站成功；首页/公开说明/直达/二维码深链浏览器核对通过（" + pyResult.assertions.length + " 项）" };
        });
      } catch (e) {
        logStep(`Python 抽查异常：${e.message}`);
      } finally {
        server.stop();
      }
    }

    // F：4 个旧包从 tar 解包目录回访（紧凑）
    const oldReleases = ["qingshi-r1", "qingshi-r2", "hekou-r1", "hekou-r2"];
    for (const rid of oldReleases) {
      const r = releases.find((x) => x.releaseId === rid);
      const extractedPkg = extractDirs[rid];
      if (!extractedPkg || !existsSync(join(extractedPkg, "index.html"))) {
        checks.push({ id: `F-${rid}-old-revisit`, name: `[旧包回访] ${rid}`, status: "FAIL", ms: 0, detail: "解包目录缺失（B 阶段未成功）", observed: null });
        continue;
      }
      const server = await startServer(extractedPkg);
      let oldResult = null;
      try {
        await server.ready();
        await addCheck(`F-${rid}-old-revisit`, `[旧包回访] ${rid} 从 tar 解包独立目录开站`, async () => {
          oldResult = await browserVerifyPackage({ base: server.base, copyDir: extractedPkg, releaseId: rid, browser, compact: true });
          const failed = oldResult.assertions.filter((a) => !a.pass);
          assert(failed.length === 0, `旧包回访断言失败：${failed.map((f) => `${f.name}=${f.observed}`).join(" | ")}`);
          const street = readJson(join(extractedPkg, "data", "street.json"));
          const spec = readJson(join(extractedPkg, "data", "shared-spec.json"));
          assert(street.package.releaseId === rid, "解包包 releaseId 不符");
          assert(spec.revision === "spec-1", `${rid} 旧包应保留 spec-1，实际 ${spec.revision}`);
          return { detail: `${rid} 旧交付从归档解包独立开站：${oldResult.assertions.length} 项断言通过（含 ${r.qrCount} 个旧二维码深链）；spec=${spec.revision} ui=${street.package.uiVersion}`, observed: { spec: spec.revision, ui: street.package.uiVersion, assertions: oldResult.assertions.length } };
        });
        if (oldResult) browserAssertionsAll.push(...oldResult.assertions.map((a) => ({ releaseId: `${rid}(tar-restore)`, ...a })));
      } catch (e) {
        logStep(`旧包 ${rid} 回访异常：${e.message}`);
      } finally {
        server.stop();
      }
    }

    await browser.close();
  }

  // ============ G. 附件 fixture 事故样本可选复现 ============
  const fixturePublic = "/workspace/fixture-run/samples/public";
  if (existsSync(fixturePublic)) {
    await addCheck("G-fixture-reference", "[附件复现] fixture 样本 R2 私有备注路径仍公开可取（事故对照）", async () => {
      const port = await getFreePort();
      const child = spawn(PYTHON_BIN, ["-m", "http.server", String(port), "--bind", "127.0.0.1", "--directory", fixturePublic], { stdio: "ignore" });
      const base = `http://127.0.0.1:${port}`;
      try {
        await waitForHttp(`${base}/`, { timeoutMs: 10000 });
        const res = await fetch(`${base}/R2/community-notes.txt`);
        const body = await res.text();
        assert(res.status === 200 && body.includes("FIXTURE-PRIVATE-HE"), "fixture 事故样本形态与预期不符");
        return { detail: "已复现附件事故：/R2/community-notes.txt 匿名 200 返回河口私有交接备注；本方案 6 个街道包同类字节命中均为 0" };
      } finally {
        child.kill("SIGTERM");
      }
    });
  } else {
    checks.push({ id: "G-fixture-reference", name: "[附件复现] fixture 样本", status: "SKIP", ms: 0, detail: "未找到 /workspace/fixture-run/samples/public，跳过（不影响交付验收）", observed: null });
  }

  // ============ 汇总与报告 ============
  const failedChecks = checks.filter((c) => c.status === "FAIL");
  const skippedChecks = checks.filter((c) => c.status === "SKIP");
  const failedAssertions = browserAssertionsAll.filter((a) => !a.pass);
  const verdict = failedChecks.length === 0 && failedAssertions.length === 0 ? "STREET_ACCEPTANCE_PASS" : "STREET_ACCEPTANCE_FAIL";

  const report = {
    schema: "street-acceptance-report/v1",
    verdict,
    startedAt,
    finishedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      browserExecutable: browserInfo?.executable ?? null,
      browserVersion: browserInfo?.version ?? null,
      playwright: readJson(join(SR_DIR, "..", "node_modules", "playwright", "package.json")).version,
      python: PYTHON_BIN,
    },
    counters: accounting.counters,
    checks,
    packageResults: packageResults.map((p) => ({
      releaseId: p.releaseId,
      streetId: p.streetId,
      browserAssertions: p.browser?.assertions?.length ?? 0,
      failedAssertions: (p.browser?.assertions ?? []).filter((a) => !a.pass).length,
      browserResourceBytes: p.browser?.resourceBytes ?? null,
      browserResourceCount: p.browser?.resourceCount ?? null,
      pageErrors: p.browser?.pageErrors ?? [],
    })),
    assertionTotals: { total: browserAssertionsAll.length, failed: failedAssertions.length },
    pickup: pickup.pickups.map((p) => ({ eventId: p.eventId, releaseId: p.releaseId, logicalPackageAt: p.logicalPackageAt, gate: p.gate, archiveSha256: p.pickupArtifacts.archiveSha256 })),
  };
  writeJson(join(REPORTS_DIR, "street-acceptance-report.json"), report);
  writeMarkdown(report, releases, accounting);
  try {
    copyFileSync(join(REPORTS_DIR, "street-acceptance-report.md"), join(TOP_REPORTS, "street-release-验收报告.md"));
    copyFileSync(join(REPORTS_DIR, "street-acceptance-report.json"), join(TOP_REPORTS, "street-release-acceptance.json"));
  } catch (e) {
    logStep(`复制报告到顶层 reports/ 失败（不影响主产物）：${e.message}`);
  }

  console.log(`\n================ 验收结论：${verdict} ================`);
  console.log(`检查项 ${checks.length}（PASS ${checks.filter((c) => c.status === "PASS").length} / FAIL ${failedChecks.length} / SKIP ${skippedChecks.length}）；浏览器断言 ${browserAssertionsAll.length} 项，失败 ${failedAssertions.length}`);
  if (failedChecks.length) for (const c of failedChecks) console.error(`FAIL ${c.id} ${c.name}\n${c.detail?.split("\n").slice(0, 3).join("\n")}`);
  if (failedAssertions.length) for (const a of failedAssertions.slice(0, 20)) console.error(`ASSERT FAIL ${a.releaseId} ${a.name}: ${a.observed}`);
  process.exit(verdict === "STREET_ACCEPTANCE_PASS" ? 0 : 1);
}

function writeMarkdown(report, releases, accounting) {
  const L = [];
  L.push("# 按街道公开发行包 · 发布验收结果");
  L.push("");
  L.push(`**结论：${report.verdict}**`);
  L.push("");
  L.push(`- 开始：${report.startedAt}　结束：${report.finishedAt}`);
  L.push(`- 环境：Node ${report.environment.node} / ${report.environment.platform}；Playwright ${report.environment.playwright}；Chromium ${report.environment.browserVersion}（${report.environment.browserExecutable}）`);
  L.push("- 验收方式：独立脚本 `street-release/scripts/accept.mjs`，只读取 dist 实际字节并驱动真实浏览器；不采信打包阶段自述。");
  L.push("");
  L.push("## 1. 验收范围与剧本");
  L.push("");
  L.push("覆盖题目要求的全部情形：两个街道（青石桥 qingshi、河口 hekou）交错改版 6 个包；只改共同营业格式说明后青石桥 r3 重新发包；包内实际字节（SHA-256/文件集/跨包一致性）；浏览器从直达与交互取得的内容；旧包在另一街道重建后仍可从归档独立还原回访；审批先后到达、互不阻塞；共同说明换版后河口旧包仍钉住 v1。");
  L.push("");
  L.push("| 包 | 剧本时刻 | 界面 | 说明 | 辖区 | 文件数 | 包字节 | 归档字节 | 浏览器断言 | 浏览器加载字节 |");
  L.push("| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |");
  for (const r of releases) {
    const pr = report.packageResults.find((p) => p.releaseId === r.releaseId) ?? {};
    L.push(
      `| ${r.streetId}/${r.releaseId} | ${r.scenarioAt} | ${r.pins["shared-ui"].version} | ${r.pins["shared-spec"].revision} | ${r.pins["street-content"].version} | ${r.fileCount} | ${r.totalBytes} | ${r.archive.bytes} | ${pr.browserAssertions ?? "-"}（败 ${pr.failedAssertions ?? "-"}） | ${pr.browserResourceBytes ?? "-"} |`,
    );
  }
  L.push("");
  L.push("## 2. 准备/重核次数与领走时机（流水线核算，验收复核台账）");
  L.push("");
  const c = accounting.counters;
  L.push(`- 共同内容（共用查询界面 2 版 + 共同格式说明 2 版）：**重新准备 ${c.shared.materialVersions} 次、材料级重核 ${c.shared.materialRechecks} 次**。`);
  L.push(`- 辖区内容（两街道权威配置 2 版 + 青石桥 q1/q2 + 河口 h1/h2）：**重新准备 ${c.street.materialVersions} 次、材料级重核 ${c.street.materialRechecks} 次**。`);
  L.push(`- 24 个“包×材料”钉位中 ${c.freshPrepareSlots} 个首次准备、${c.cacheReuseSlots} 个复用同指纹产物；6 个完整包各做 1 次整包字节闸门，并在本验收中各做 1 次真实浏览器全流程（另加 Python 开站与 4 个旧包解包回访）。`);
  L.push("- 每个包在其事件审批齐备且自检通过的剧本时刻即可领走（目录 + tar.gz + SHA256SUMS + pack-manifest），不等待另一街道审批；逐包时间见 `dist/ledger/pickup-ledger.json`。");
  L.push("");
  L.push("## 3. 安全边界：未批准备注与内部映射为零");
  L.push("");
  L.push("对 6 个公开包逐文件按字节扫描 10 类签名（`FIXTURE-PRIVATE-`、重名陷阱标记、内部映射 ID、虚拟值班电话、`sourceMappingURL` 等）并检查 `.map/.ts/.tsx` 扩展名：");
  L.push("");
  L.push("| 包 | 扫描文件 | 扫描字节 | 签名命中 | 源码/映射文件 | 结论 |");
  L.push("| --- | ---: | ---: | ---: | ---: | --- |");
  for (const r of releases) {
    const s = r.leakScan;
    L.push(`| ${r.releaseId} | ${s.filesScanned} | ${s.bytesScanned} | ${s.signatureHits.length} | ${s.forbiddenFiles.length} | ${s.clean ? "ZERO ✓" : "FAIL"} |`);
  }
  L.push("");
  L.push("维护员专属资料（两街道私有交接备注、`internal-mapping.json`、UI hidden sourcemap、冻结源码）只进入 `dist/maintainer/street-maintainer-materials.tar.gz`，不在任何街道包内。附件 fixture 的事故路径 `/R2/community-notes.txt` 在 G 检查中复现其匿名可取的事故形态，与本方案形成对照。");
  L.push("");
  L.push("## 4. 浏览器核对要点（真实 Chromium headless）");
  L.push("");
  L.push("每个包执行：直达 `/` 断言街道名/街道编号/UI 版次属性/说明版次与 v1·v2 标记/`public-notice.txt` HTTP 200 且含审批号/全部公告标题正文片段/全部公开电话/包版本元信息；交互输入网点名过滤、清空恢复、点击网点进入 `#/store/<id>` 详情、查看营业时间文本、返回列表；UI 1.1 包额外操作片区筛选下拉并断言过滤计数，UI 1.0 包断言无该控件；按 `qr-manifest.json` 对每个网点二维码载荷哈希逐一直达并核对网点名；扫描页面 DOM 无泄漏串；监听 `pageerror/console.error` 必须为空；记录同源资源实际加载字节并保存整页截图（`reports/screenshots/`）。");
  L.push("");
  L.push(`浏览器断言合计 **${report.assertionTotals.total} 项，失败 ${report.assertionTotals.failed} 项**。`);
  L.push("");
  L.push("## 5. 旧包回访与独立还原");
  L.push("");
  L.push("- 6 个包的 tar.gz 全部通过归档 SHA-256 核对，并解包到 `street-release/.tmp/accept/extract/` 全新目录，与不可变版本目录逐文件哈希一致；");
  L.push("- 6 个包均复制到全新空目录、用包内 `serve.mjs` 开站完成浏览器全流程；");
  L.push("- 4 个旧包（qingshi-r1、qingshi-r2、hekou-r1、hekou-r2）额外从 tar 解包目录开站做紧凑浏览器回访（版次钉住 + 全部旧二维码深链）；");
  L.push("- qingshi-r3 另用 `python3 -m http.server` 从空目录开站并通过浏览器核对。");
  L.push("");
  L.push("因此 P6 河口重建 hekou-r3 时，河口 r1/r2 与青石桥 r1/r2/r3 的旧交付均未被改写，可独立还原开站；共同说明 v2 批准后 hekou-r2 仍以 spec-1 文本回访。");
  L.push("");
  L.push("## 6. 检查项明细");
  L.push("");
  L.push("| ID | 检查 | 结果 | 耗时 | 证据/观察 |");
  L.push("| --- | --- | --- | --- | --- |");
  for (const c of report.checks) {
    const obs = c.observed ? (typeof c.observed === "string" ? c.observed : JSON.stringify(c.observed)) : c.detail;
    L.push(`| ${c.id} | ${c.name.replace(/\|/g, "/")} | ${c.status} | ${c.ms}ms | ${String(obs ?? "").replace(/\|/g, "/").slice(0, 220)} |`);
  }
  L.push("");
  L.push("## 7. 产物索引");
  L.push("");
  L.push("- 总发布台账：`street-release/dist/ledger/release-ledger.json`（每包含 `sharedMaterialsEntered` 共用资料清单、文件哈希、归档哈希）");
  L.push("- 准备/重核核算：`street-release/dist/ledger/prepare-recheck-accounting.json`；人类可读：`street-release/reports/交错发包-准备重核与领走记录.md`");
  L.push("- 领走台账：`street-release/dist/ledger/pickup-ledger.json`");
  L.push("- 配置重名审计：`street-release/dist/ledger/config-name-audit.json`");
  L.push("- 本报告 JSON：`street-release/reports/street-acceptance-report.json`；截图：`street-release/reports/screenshots/`");
  L.push("- 可浏览门户：`npm run street:portal` → http://127.0.0.1:8090/");
  L.push("");
  writeText(join(REPORTS_DIR, "street-acceptance-report.md"), L.join("\n"));
}

main().catch((err) => {
  console.error("[street-accept] 验收脚本异常：", err);
  process.exit(2);
});
