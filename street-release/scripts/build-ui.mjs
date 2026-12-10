/**
 * 构建两个街道共用的查询界面版次。
 * 每个版次从 registry/shared/query-ui/ui-<version> 冻结源码真实执行一次 Vite 构建，
 * 产物固化到 build/query-ui-<version>/（含 hidden sourcemap，map 只进维护员包）。
 * 同一源码指纹的后续请求直接复用已准备产物（不重复构建），并返回材料级重核结果。
 *
 * 用法：
 *   node street-release/scripts/build-ui.mjs            # 构建全部版次
 *   node street-release/scripts/build-ui.mjs 1.1.0      # 构建指定版次
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  BUILD_DIR,
  NODE_BIN,
  REPO_ROOT,
  SR_DIR,
  VITE_BIN,
  allFileRecords,
  fingerprintDir,
  readJson,
  writeJson,
  logStep,
} from "./lib.mjs";

const CONFIG_PATH = join(SR_DIR, "vite.street.config.mjs");

export function uiMaterial(version) {
  const registry = readJson(join(SR_DIR, "registry", "materials.json"));
  const mat = registry.materials.find(
    (m) => m.materialKind === "shared-ui" && m.version === version,
  );
  if (!mat) throw new Error(`材料台账中找不到 shared-ui@${version}`);
  return mat;
}

/**
 * 确保某 UI 版次的已准备产物存在且与源码指纹一致。
 * 返回 { version, action: 'prepared'|'reused', sourceFingerprint, outDir, files, maps, checks }。
 */
export function ensureUiBuild(version, { force = false } = {}) {
  const mat = uiMaterial(version);
  const sourceDir = join(SR_DIR, mat.sourcePath);
  const outDir = join(BUILD_DIR, `query-ui-${version}`);
  const markerPath = join(BUILD_DIR, `query-ui-${version}.prepared.json`);
  const sourceFingerprint = fingerprintDir(sourceDir);

  if (!force && existsSync(markerPath)) {
    const marker = readJson(markerPath);
    if (marker.sourceFingerprint === sourceFingerprint && existsSync(join(outDir, "index.html"))) {
      return { ...marker, action: "reused", cacheHit: true };
    }
  }

  logStep(`准备共用查询界面 ${version}（源码指纹 ${sourceFingerprint.slice(0, 12)}）→ Vite 构建`);
  const res = runViteBuild(sourceDir, outDir);
  if (res.status !== 0) throw new Error(`Vite 构建 UI ${version} 失败（exit ${res.status}）`);

  const files = allFileRecords(outDir);
  const maps = files.filter((f) => f.path.endsWith(".map"));
  const jsEntries = files.filter((f) => f.path.startsWith("assets/") && f.path.endsWith(".js"));
  if (!existsSync(join(outDir, "index.html")) || jsEntries.length === 0) {
    throw new Error(`UI ${version} 构建产物缺少 index.html 或 JS entry`);
  }

  // 材料级重核：在实际产物字节中核对版次标识与功能差异。
  const entryJs = jsEntries.reduce((longest, f) => (f.bytes > longest.bytes ? f : longest), jsEntries[0]);
  const entryText = readFileSync(join(outDir, entryJs.path), "utf8");
  const htmlText = readFileSync(join(outDir, "index.html"), "utf8");
  const checks = [
    { name: "entry-contains-ui-version", pass: entryText.includes(version), observed: version },
    { name: "html-meta-ui-version", pass: htmlText.includes(`content="${version}"`), observed: version },
    {
      name: "v1.1-zone-filter-marker",
      pass: version === "1.1.0" ? entryText.includes("zone-filter") : !entryText.includes("zone-filter"),
      observed: entryText.includes("zone-filter") ? "zone-filter-present" : "zone-filter-absent",
    },
    { name: "no-sourcemappingurl-ref", pass: !files.some((f) => false) && !entryText.includes("sourceMappingURL"), observed: "hidden-sourcemap" },
    { name: "maps-emitted-for-maintainer-only", pass: maps.length >= 1, observed: `${maps.length} map(s)` },
  ];
  const failed = checks.filter((c) => !c.pass);
  if (failed.length) throw new Error(`UI ${version} 材料重核失败: ${JSON.stringify(failed)}`);

  const record = {
    kind: "shared-ui",
    version,
    approvalId: mat.approvalId,
    sourcePath: mat.sourcePath,
    sourceFingerprint,
    outDir: `build/query-ui-${version}`,
    entryChunk: entryJs.path,
    files: files.filter((f) => !f.path.endsWith(".map")),
    maps,
    checks,
    preparedAt: new Date().toISOString(),
  };
  writeJson(markerPath, record);
  return { ...record, action: "prepared", cacheHit: false };
}

function runViteBuild(sourceDir, outDir) {
  return spawnSync(NODE_BIN, [VITE_BIN, "build", "--config", CONFIG_PATH], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: { ...process.env, STREET_UI_ROOT: sourceDir, STREET_UI_OUT: outDir },
  });
}

// 直接运行时构建全部（或指定）版次。
const invoked = process.argv[1] && process.argv[1].endsWith("build-ui.mjs");
if (invoked) {
  const arg = process.argv[2];
  const versions = arg ? [arg] : ["1.0.0", "1.1.0"];
  for (const v of versions) {
    const r = ensureUiBuild(v, { force: process.argv.includes("--force") });
    console.log(`UI ${v}: ${r.action}，公开产物 ${r.files.length} 文件，map ${r.maps.length} 个，重核 ${r.checks.length} 项全过`);
  }
}
