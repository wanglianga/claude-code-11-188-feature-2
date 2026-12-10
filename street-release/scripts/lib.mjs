/**
 * 按街道公开发行包流水线 —— 公共工具。
 * 所有路径以仓库根（street-release 的上一级）为基准，保证从任意 cwd 运行结果一致。
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  copyFileSync,
  createReadStream,
} from "node:fs";
import { dirname, join, relative, resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import net from "node:net";

export const SR_DIR = dirname(dirname(fileURLToPath(import.meta.url))); // .../street-release
export const REPO_ROOT = dirname(SR_DIR);
export const REG_DIR = join(SR_DIR, "registry");
export const BUILD_DIR = join(SR_DIR, "build");
export const DIST_DIR = join(SR_DIR, "dist");
export const STREETS_DIST = join(DIST_DIR, "streets");
export const ARCHIVES_DIR = join(DIST_DIR, "archives");
export const LEDGER_DIR = join(DIST_DIR, "ledger");
export const MAINTAINER_DIST = join(DIST_DIR, "maintainer");
export const REPORTS_DIR = join(SR_DIR, "reports");
export const TMP_DIR = join(SR_DIR, ".tmp");

export const NODE_BIN = process.execPath;
export const VITE_BIN = join(REPO_ROOT, "node_modules", "vite", "bin", "vite.js");
export const PYTHON_BIN = existsSync("/opt/python-3.12/bin/python3") ? "/opt/python-3.12/bin/python3" : "python3";

/** 公开包中禁止出现的字节签名（未批准备注 / 内部映射 / 重名陷阱 / 私有联系方式）。 */
export const FORBIDDEN_SIGNATURES = [
  "FIXTURE-PRIVATE-",
  "DUPNAME_TRAP_",
  "DUPNAME_MISFILED_",
  "INTERNAL_MAP_STREET_ALIAS",
  "INTERNAL_CONTACT_MAP",
  "138-0000-0001",
  "139-0000-0002",
  "0571-8800-0000",
  "未批准公开发行",
  "sourceMappingURL",
];

/** 公开包中不允许存在的文件扩展名（源码 / 调试映射）。 */
export const FORBIDDEN_EXTENSIONS = [".map", ".ts", ".tsx"];

export function ensureDir(p) {
  mkdirSync(p, { recursive: true });
  return p;
}

export function rmrf(p) {
  if (existsSync(p)) rmSync(p, { recursive: true, force: true });
}

export function readJson(p) {
  return JSON.parse(readFileSync(p, "utf8"));
}

export function writeJson(p, obj) {
  ensureDir(dirname(p));
  writeFileSync(p, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

export function writeText(p, text) {
  ensureDir(dirname(p));
  writeFileSync(p, text, "utf8");
}

export function sha256Bytes(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function sha256File(p) {
  const h = createHash("sha256");
  // 同步流式即可，包体都很小；用 readFileSync 更简单可靠。
  return sha256Bytes(readFileSync(p));
}

export function sha256Text(text) {
  return sha256Bytes(Buffer.from(text, "utf8"));
}

/** 递归列出文件，返回相对于 root 的 posix 路径（排序）。 */
export function walkFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = statSync(abs);
      if (st.isDirectory()) walk(abs);
      else if (st.isFile()) out.push(relative(root, abs).split(/[\\/]/).join("/"));
    }
  };
  if (existsSync(root)) walk(root);
  return out.sort();
}

/** 计算一个目录的内容指纹：相对路径 + sha256（路径排序）。 */
export function fingerprintDir(root) {
  const files = walkFiles(root);
  const h = createHash("sha256");
  for (const rel of files) {
    h.update(rel);
    h.update(sha256File(join(root, rel)));
  }
  return h.digest("hex");
}

export function fileRecord(root, rel) {
  const abs = join(root, rel);
  const buf = readFileSync(abs);
  return { path: rel, bytes: buf.length, sha256: sha256Bytes(buf) };
}

export function allFileRecords(root) {
  return walkFiles(root).map((rel) => fileRecord(root, rel));
}

export function copyFileSafe(src, dst) {
  ensureDir(dirname(dst));
  copyFileSync(src, dst);
}

/** 只复制允许的文件（按扩展名/白名单），返回复制的相对路径列表。 */
export function copyFilesByExt(srcRoot, dstRoot, exts) {
  const copied = [];
  for (const rel of walkFiles(srcRoot)) {
    if (exts.some((e) => rel.toLowerCase().endsWith(e))) {
      copyFileSafe(join(srcRoot, rel), join(dstRoot, rel));
      copied.push(rel);
    }
  }
  return copied.sort();
}

/**
 * 对一个公开包目录做泄漏扫描：
 * - 禁止扩展名文件数；
 * - 所有文件字节中禁止签名命中（二进制 QR/PNG 也按字节扫描）。
 * 返回结构化结果（不含命中原文，只给签名编号与文件，避免报告自身扩散备注）。
 */
export function scanPublicPackage(pkgDir) {
  const files = walkFiles(pkgDir);
  const forbiddenFiles = [];
  const hits = [];
  let bytesScanned = 0;
  for (const rel of files) {
    const lower = rel.toLowerCase();
    if (FORBIDDEN_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      forbiddenFiles.push(rel);
    }
    const buf = readFileSync(join(pkgDir, rel));
    bytesScanned += buf.length;
    for (let i = 0; i < FORBIDDEN_SIGNATURES.length; i += 1) {
      const sig = FORBIDDEN_SIGNATURES[i];
      if (buf.includes(Buffer.from(sig, "utf8"))) {
        hits.push({ signatureIndex: i, signatureId: `LEAK-SIG-${String(i + 1).padStart(2, "0")}`, file: rel });
      }
    }
  }
  return {
    filesScanned: files.length,
    bytesScanned,
    forbiddenFiles,
    signatureHits: hits,
    clean: forbiddenFiles.length === 0 && hits.length === 0,
  };
}

/** 生成标准 SHA256SUMS 文本（覆盖目录内除 SHA256SUMS 外全部文件）。 */
export function writeSha256Sums(pkgDir) {
  const rels = walkFiles(pkgDir).filter((rel) => rel !== "SHA256SUMS");
  const lines = rels.map((rel) => `${sha256File(join(pkgDir, rel))}  ${rel}`);
  writeText(join(pkgDir, "SHA256SUMS"), lines.join("\n") + "\n");
  return lines;
}

/** 校验 SHA256SUMS，返回 {ok, checked, mismatches}。 */
export function verifySha256Sums(pkgDir) {
  const sumsPath = join(pkgDir, "SHA256SUMS");
  if (!existsSync(sumsPath)) return { ok: false, checked: 0, mismatches: [{ file: "SHA256SUMS", reason: "missing" }] };
  const text = readFileSync(sumsPath, "utf8");
  const mismatches = [];
  let checked = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const m = line.match(/^([0-9a-f]{64})  (.+)$/);
    if (!m) {
      mismatches.push({ file: line.slice(0, 40), reason: "malformed-line" });
      continue;
    }
    const [, expected, rel] = m;
    const abs = join(pkgDir, rel);
    checked += 1;
    if (!existsSync(abs)) {
      mismatches.push({ file: rel, reason: "missing-file" });
    } else {
      const actual = sha256File(abs);
      if (actual !== expected) mismatches.push({ file: rel, reason: "hash-mismatch", expected, actual });
    }
  }
  return { ok: mismatches.length === 0, checked, mismatches };
}

export function makeTarGz(archivePath, cwd, entryName) {
  ensureDir(dirname(archivePath));
  const res = spawnSync("tar", ["-czf", archivePath, "-C", cwd, entryName], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`tar 打包失败: ${res.stderr || res.stdout}`);
  return archivePath;
}

export function extractTarGz(archivePath, destDir) {
  ensureDir(destDir);
  const res = spawnSync("tar", ["-xzf", archivePath, "-C", destDir], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`tar 解包失败 ${archivePath}: ${res.stderr || res.stdout}`);
  return destDir;
}

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

export async function waitForHttp(url, { timeoutMs = 8000, intervalMs = 150 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { method: "GET" });
      if (res.ok || res.status === 404) return res;
      lastErr = `HTTP ${res.status}`;
    } catch (e) {
      lastErr = e.message;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`等待服务就绪超时 ${url}: ${lastErr}`);
}

/** 简单的深度差异：返回变化的叶子路径数组（用于证明“只改一张告示”）。 */
export function diffJsonPaths(a, b, prefix = "") {
  const changes = [];
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") {
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push(prefix || "$");
    return changes;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    const aa = Array.isArray(a) ? a : [];
    const bb = Array.isArray(b) ? b : [];
    const n = Math.max(aa.length, bb.length);
    for (let i = 0; i < n; i += 1) {
      changes.push(...diffJsonPaths(aa[i], bb[i], `${prefix}[${i}]`));
    }
    return changes;
  }
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of [...keys].sort()) {
    changes.push(...diffJsonPaths(a?.[k], b?.[k], prefix ? `${prefix}.${k}` : k));
  }
  return changes;
}

export function logStep(msg) {
  console.log(`[street-release] ${msg}`);
}

// 避免 createReadStream 未使用告警（保留给未来流式大文件）。
export { createReadStream, resolve, posix };
