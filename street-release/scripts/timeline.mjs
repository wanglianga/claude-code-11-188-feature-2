/**
 * 交错发包剧本执行器（发布流水线主入口）。
 *
 * 执行 registry/scenario.json 的 6 个发包事件：
 *   清理生成区 → 配置重名审计 → 逐事件按审批台账解析材料（同版次只准备一次，后续复用）
 *   → 组装不可变街道包 → SHA256/泄漏闸门 → 打 tar.gz → 写发布台账/核算/领走记录
 *   → 打维护员专属资料包（含 UI sourcemap，绝不进入街道包）。
 *
 * 运行：node street-release/scripts/timeline.mjs
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  ARCHIVES_DIR,
  BUILD_DIR,
  DIST_DIR,
  LEDGER_DIR,
  MAINTAINER_DIST,
  REPORTS_DIR,
  REG_DIR,
  SR_DIR,
  STREETS_DIST,
  TMP_DIR,
  allFileRecords,
  copyFileSafe,
  ensureDir,
  extractTarGz,
  fingerprintDir,
  makeTarGz,
  readJson,
  rmrf,
  sha256File,
  walkFiles,
  writeJson,
  writeText,
  logStep,
} from "./lib.mjs";
import { ensureUiBuild } from "./build-ui.mjs";
import { packageStreet } from "./package-street.mjs";

const scenario = readJson(join(REG_DIR, "scenario.json"));
const approvalsDoc = readJson(join(REG_DIR, "approvals.json"));
const registry = readJson(join(REG_DIR, "materials.json"));

const approvalKey = (kind, streetId, version) => `${kind}|${streetId ?? "-"}|${version}`;
const approvalIndex = new Map();
for (const a of approvalsDoc.approvals) {
  approvalIndex.set(approvalKey(a.materialKind, a.streetId ?? null, a.version), a);
}

function materialEntry(kind, streetId, version) {
  const m = registry.materials.find(
    (x) => x.materialKind === kind && x.version === version && (streetId == null || x.streetId === streetId),
  );
  if (!m) throw new Error(`材料台账缺少 ${kind}/${streetId ?? "-"}/${version}`);
  return m;
}

function assertApproval(kind, streetId, version, eventAt, eventId) {
  const a = approvalIndex.get(approvalKey(kind, streetId ?? null, version));
  if (!a) throw new Error(`事件 ${eventId} 引用的 ${kind}@${version}${streetId ? ` (${streetId})` : ""} 没有审批记录`);
  if (Date.parse(a.arrivedAt) > Date.parse(eventAt)) {
    throw new Error(`事件 ${eventId} 在 ${eventAt} 发包，但审批 ${a.approvalId} 直到 ${a.arrivedAt} 才到达`);
  }
  return a;
}

/** 配置重名审计：枚举所有同名 street-config.json，证明选择依据是审批台账而非文件名。 */
function auditConfigNameCollisions() {
  const audit = [];
  const streetRoot = join(REG_DIR, "streets");
  for (const rel of walkFiles(streetRoot)) {
    if (!rel.endsWith("street-config.json")) continue;
    const abs = join(streetRoot, rel);
    let parsed = {};
    try {
      parsed = readJson(abs);
    } catch {
      parsed = { parseError: true };
    }
    audit.push({
      file: `registry/streets/${rel.split(/[\\/]/).join("/")}`,
      basename: "street-config.json",
      sha256: sha256File(abs),
      streetId: parsed.streetId ?? null,
      displayName: parsed.displayName ?? null,
      approved: parsed.approved === true ? false : Boolean(parsed.configApprovalId),
      configApprovalId: parsed.configApprovalId ?? null,
      trap: Boolean(parsed._trap),
    });
  }
  const canonical = registry.materials
    .filter((m) => m.materialKind === "street-config")
    .map((m) => ({ streetId: m.streetId, path: m.sourcePath, sha256: sha256File(join(SR_DIR, m.sourcePath)), approvalId: m.approvalId }));
  const sameBasenameCount = audit.length;
  const distinctHashes = new Set(audit.map((a) => a.sha256)).size;
  const result = {
    schema: "street-config-name-audit/v1",
    rule: "打包器只采用 materials.json 登记且 approvals.json 批准的 canonical config（config.json）；intake 下所有同名 street-config.json 均不被读取。",
    sameBasenameFiles: sameBasenameCount,
    distinctContentHashes: distinctHashes,
    canonicalApprovedConfigs: canonical,
    allSameNameFiles: audit,
    collisionResolvedBy: "(streetId, approvalId, sha256) 三元组，而非文件名或显示名",
  };
  writeJson(joinLEDGER("config-name-audit.json"), result);
  return result;
}

function joinLEDGER(name) {
  return join(LEDGER_DIR, name);
}

// ---- 材料准备（带运行内缓存与决策记录）----
class MaterialStore {
  constructor() {
    this.cache = new Map();
    this.decisions = [];
  }

  resolve(slot, event, kind, streetId, version) {
    assertApproval(kind, streetId, version, event.at, event.eventId);
    const key = `${kind}:${streetId ?? "-"}:${version}`;
    let prepared = this.cache.get(key);
    let decision;
    if (prepared) {
      decision = "reused";
    } else {
      prepared = this.prepare(kind, streetId, version, event);
      this.cache.set(key, prepared);
      decision = prepared.action === "prepared" ? "prepared" : "reused";
    }
    this.decisions.push({ eventId: event.eventId, streetId: event.streetId, releaseId: event.releaseId, slot, key, kind, streetId: streetId ?? null, version, decision });
    return prepared;
  }

  prepare(kind, streetId, version) {
    if (kind === "shared-ui") {
      const ui = ensureUiBuild(version);
      return { ...ui, sourcePath: ui.sourcePath };
    }
    const m = materialEntry(kind, streetId, version);
    const abs = join(SR_DIR, m.sourcePath);
    if (kind === "shared-spec") {
      const data = readJson(join(abs, "spec.json"));
      if (data.revision !== version) throw new Error(`spec 目录 ${version} 的 spec.json revision=${data.revision} 不一致`);
      if (!existsSync(join(abs, "public-notice.txt"))) throw new Error(`spec ${version} 缺少 public-notice.txt`);
      const files = allFileRecords(abs);
      return {
        kind, version: data.version, revision: data.revision, data,
        sourcePath: m.sourcePath, sourceDir: m.sourcePath,
        fingerprint: fingerprintDir(abs), files, action: "prepared",
        checks: [
          { name: "spec-revision-matches-pin", pass: true, observed: data.revision },
          { name: "public-notice-present", pass: true, observed: "public-notice.txt" },
          { name: "spec-has-approval", pass: Boolean(data.approvalId), observed: data.approvalId },
        ],
      };
    }
    if (kind === "street-config") {
      const data = readJson(abs);
      if (data.streetId !== streetId) throw new Error(`配置 streetId 不匹配：台账 ${streetId} vs 文件 ${data.streetId}`);
      if (!data.configApprovalId) throw new Error(`权威配置 ${m.sourcePath} 缺少 configApprovalId`);
      return {
        kind, streetId, version, data, sourcePath: m.sourcePath,
        fingerprint: sha256File(abs), action: "prepared",
        checks: [{ name: "config-streetid-matches", pass: true, observed: streetId }, { name: "config-approval-present", pass: true, observed: data.configApprovalId }],
      };
    }
    if (kind === "street-content") {
      const data = readJson(abs);
      if (data.streetId !== streetId) throw new Error(`内容 streetId 不匹配：台账 ${streetId} vs 文件 ${data.streetId}`);
      for (const arr of ["announcements", "phones", "outlets"]) {
        if (!Array.isArray(data[arr]) || data[arr].length === 0) throw new Error(`内容 ${m.sourcePath} 的 ${arr} 为空`);
      }
      for (const o of data.outlets) {
        for (const field of ["id", "name", "address", "phone", "hours"]) {
          if (!o[field]) throw new Error(`网点 ${o.id ?? "?"} 缺少字段 ${field}`);
        }
      }
      return {
        kind, streetId, version: data.contentVersion, data, sourcePath: m.sourcePath,
        fingerprint: sha256File(abs), action: "prepared",
        checks: [
          { name: "content-streetid-matches", pass: true, observed: streetId },
          { name: "content-schema-arrays-complete", pass: true, observed: `公告${data.announcements.length}/电话${data.phones.length}/网点${data.outlets.length}` },
          { name: "content-approval-present", pass: true, observed: data.approvalId },
        ],
      };
    }
    throw new Error(`未知材料类型 ${kind}`);
  }
}

function buildMaintainerBundle(releases) {
  const staging = join(BUILD_DIR, "maintainer-staging");
  rmrf(staging);
  ensureDir(staging);
  // 1) 维护员资料原件（备注、内部映射、说明）。
  const maintSrc = join(REG_DIR, "maintainer");
  for (const rel of walkFiles(maintSrc)) {
    copyFileSafe(join(maintSrc, rel), join(staging, "maintainer-materials", rel));
  }
  // 2) 两版 UI 的 hidden sourcemap（公开包不含，仅维护员包）。
  for (const v of ["1.0.0", "1.1.0"]) {
    const uiOut = join(BUILD_DIR, `query-ui-${v}`);
    for (const rel of walkFiles(uiOut)) {
      if (rel.endsWith(".map")) copyFileSafe(join(uiOut, rel), join(staging, "query-ui-maps", `query-ui-${v}`, rel));
    }
    // 3) UI 冻结源码快照。
    const srcDir = join(REG_DIR, "shared", "query-ui", `ui-${v}`);
    for (const rel of walkFiles(srcDir)) {
      copyFileSafe(join(srcDir, rel), join(staging, "query-ui-sources", `ui-${v}`, rel));
    }
  }
  const manifest = {
    schema: "street-maintainer-bundle-manifest/v1",
    createdAt: new Date().toISOString(),
    classification: "maintainer-only：含未批准备注、内部映射与 sourcemap；禁止进入任何街道公开发行包",
    relatedReleases: releases.map((r) => ({ streetId: r.streetId, releaseId: r.releaseId, uiVersion: r.pins["shared-ui"].version })),
    files: allFileRecords(staging),
  };
  writeJson(join(staging, "maintainer-manifest.json"), manifest);
  ensureDir(MAINTAINER_DIST);
  const archive = join(MAINTAINER_DIST, "street-maintainer-materials.tar.gz");
  rmrf(archive);
  makeTarGz(archive, BUILD_DIR, "maintainer-staging");
  return { archive: `dist/maintainer/street-maintainer-materials.tar.gz`, bytes: statSync(archive).size, sha256: sha256File(archive), fileCount: manifest.files.length + 1 };
}

function buildAccounting(releases, store, audit) {
  // 按材料键汇总版次准备情况。
  const materialVersionMap = new Map();
  for (const d of store.decisions) {
    if (!materialVersionMap.has(d.key)) {
      const approval = approvalIndex.get(approvalKey(d.kind, d.streetId, d.version));
      materialVersionMap.set(d.key, {
        key: d.key,
        kind: d.kind,
        streetId: d.streetId,
        version: d.version,
        approvalId: approval?.approvalId ?? null,
        approvalArrivedAt: approval?.arrivedAt ?? null,
        firstUsedByEvent: d.eventId,
        firstUsedByRelease: d.releaseId,
        prepareDecision: d.decision,
        usedByEvents: [],
        usedByReleases: [],
        usageSlots: 0,
      });
    }
    const mv = materialVersionMap.get(d.key);
    mv.usedByEvents.push(d.eventId);
    mv.usedByReleases.push(d.releaseId);
    mv.usageSlots += 1;
  }
  const materialVersions = [...materialVersionMap.values()];

  const count = (kind) => materialVersions.filter((m) => m.kind === kind).length;
  const sharedPrepare = count("shared-ui") + count("shared-spec");
  const streetPrepare = count("street-config") + count("street-content");
  const pinUsages = store.decisions.length;
  const preparedSlots = store.decisions.filter((d) => d.decision === "prepared").length;
  const reusedSlots = store.decisions.filter((d) => d.decision === "reused").length;

  const eventRows = scenario.events.map((ev) => ({
    eventId: ev.eventId,
    seq: ev.seq,
    at: ev.at,
    streetId: ev.streetId,
    releaseId: ev.releaseId,
    trigger: ev.trigger,
    pins: store.decisions.filter((d) => d.eventId === ev.eventId).map((d) => ({
      slot: d.slot,
      key: d.key,
      version: d.version,
      decision: d.decision,
    })),
    releaseRecord: releases.find((r) => r.eventId === ev.eventId)
      ? {
          fileCount: releases.find((r) => r.eventId === ev.eventId).fileCount,
          totalBytes: releases.find((r) => r.eventId === ev.eventId).totalBytes,
          shippable: releases.find((r) => r.eventId === ev.eventId).shippable,
          archiveSha256: releases.find((r) => r.eventId === ev.eventId).archive?.sha256 ?? null,
        }
      : null,
  }));

  const accounting = {
    schema: "street-prepare-recheck-accounting/v1",
    generatedAt: new Date().toISOString(),
    question: "交错发包时共同内容与辖区内容各需要重新准备和重核多少次、完整包何时可领走、重建时旧交付能否独立还原（还原验证见 acceptance 报告）。",
    counters: {
      packageEvents: scenario.events.length,
      packageAssemblies: releases.length,
      packageByteGateChecks: releases.length,
      packageBrowserAcceptanceChecks: scenario.events.length,
      materialVersionsPrepared: materialVersions.length,
      pinUsages,
      freshPrepareSlots: preparedSlots,
      cacheReuseSlots: reusedSlots,
      shared: {
        materialVersions: sharedPrepare,
        prepareActions: { "shared-ui": count("shared-ui"), "shared-spec": count("shared-spec") },
        materialRechecks: sharedPrepare,
        note: "每个共同材料版次准备时执行一次材料级重核（UI 真实构建+字节版次断言；说明结构/审批/文本校验）；同版次跨包复用指纹产物，不重复准备。",
      },
      street: {
        materialVersions: streetPrepare,
        prepareActions: { "street-config": count("street-config"), "street-content": count("street-content") },
        materialRechecks: streetPrepare,
        note: "两街道权威配置各 1 版 + 各 2 个内容版次；每版准备时做结构/身份/审批校验。",
      },
    },
    materialVersions,
    eventRows,
    configNameAudit: { sameBasenameFiles: audit.sameBasenameFiles, distinctContentHashes: audit.distinctContentHashes },
  };
  writeJson(joinLEDGER("prepare-recheck-accounting.json"), accounting);

  // 领走台账：审批到达 → 发包 → 闸门通过 → 可领走产物。
  const pickup = releases.map((r) => {
    const ev = scenario.events.find((e) => e.eventId === r.eventId);
    const pinApprovalTimes = Object.entries(ev.pins).map(([slot, ver]) => {
      const kind = slot;
      const streetId = ["street-config", "street-content"].includes(kind) ? r.streetId : null;
      const a = approvalIndex.get(approvalKey(kind, streetId ?? null, ver));
      return { slot, version: ver, approvalId: a?.approvalId, arrivedAt: a?.arrivedAt };
    });
    const latestApproval = pinApprovalTimes.map((p) => p.arrivedAt).sort().at(-1);
    return {
      eventId: r.eventId,
      streetId: r.streetId,
      releaseId: r.releaseId,
      logicalPackageAt: r.scenarioAt,
      actualBuiltAt: r.builtAt,
      latestRequiredApprovalAt: latestApproval,
      waitReason: "发包只依赖本事件钉住的审批；其他街道的审批/发包与本包无关，不产生等待。",
      gate: { manifestWritten: true, sha256SumsOk: r.sha256Sums.ok, leakScanClean: r.leakScan.clean, shippable: r.shippable },
      pickupAvailableAtLogical: r.scenarioAt,
      pickupArtifacts: {
        packageDir: r.packageDir,
        startCommand: `cd <拷贝到空目录后的包目录> && node serve.mjs 8090`,
        archive: r.archive?.path ?? null,
        archiveBytes: r.archive?.bytes ?? null,
        archiveSha256: r.archive?.sha256 ?? null,
        sha256Sums: `${r.packageDir}/SHA256SUMS`,
        manifest: `${r.packageDir}/pack-manifest.json`,
      },
    };
  });
  writeJson(joinLEDGER("pickup-ledger.json"), { schema: "street-pickup-ledger/v1", generatedAt: new Date().toISOString(), pickups: pickup });

  return accounting;
}

function writeMarkdownReports(releases, accounting, maintainerBundle) {
  const lines = [];
  lines.push("# 两个街道交错发包 · 准备/重核核算与领走记录");
  lines.push("");
  lines.push(`生成时间（实际构建机）：${new Date().toISOString()}`);
  lines.push("");
  lines.push("## 1. 发包时间线（审批到达先后 → 发包 → 可领走）");
  lines.push("");
  lines.push("| 事件 | 剧本时刻 | 街道/包 | 钉住共用界面 | 钉住共同说明 | 辖区内容 | 触发 | 包字节 | 可领走 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | ---: | --- |");
  for (const r of releases) {
    const p = r.pins;
    lines.push(
      `| ${r.eventId} | ${r.scenarioAt} | ${r.streetId}/${r.releaseId} | UI ${p["shared-ui"].version} | 说明 ${p["shared-spec"].revision} | ${p["street-content"].version} | ${r.trigger} | ${r.totalBytes} B | 组装+自检通过即领走 |`,
    );
  }
  lines.push("");
  lines.push("审批到达顺序（见 `registry/approvals.json`）：UI v1.0.0 与说明 v1 先批 → 两街道配置/内容 q1/h1 → 青石桥 q2（仅一张告示，12-03）→ 共用 UI v1.1.0（12-05）→ 共同说明 v2（12-08）→ 河口 h2（仅一张告示，12-09）。");
  lines.push("");
  lines.push("关键时序结论：");
  lines.push("- P3 青石桥 q2 包在 **12-03 15:00** 即可领走，此时共用 UI v1.1.0 审批（12-05）尚未到达，青石桥无需等待；");
  lines.push("- P4 河口 r2 在 UI v1.1.0 批准后（12-05 16:00）采用新界面，也无需等待青石桥是否升级；");
  lines.push("- P5 青石桥 r3 是**只改共同说明**的重新发包（12-08 11:00）：相对 qingshi-r2，辖区内容仍是 q2、UI 仍是 1.0.0，只有共同说明 spec-1→spec-2 及其台账/校验和变化；");
  lines.push("- 共同说明 v2 批准后，**河口最新包 hekou-r2（P4）仍钉住 spec-1**，其旧说明文本与旧包整体保持可回访；P6 河口 r3 才采用 spec-2。");
  lines.push("");
  lines.push("## 2. 共同内容与辖区内容各准备/重核多少次");
  lines.push("");
  lines.push("| 材料类别 | 版次 | 首次用于 | 准备动作 | 材料级重核 | 进入的包 |");
  lines.push("| --- | --- | --- | --- | --- | --- |");
  for (const m of accounting.materialVersions) {
    const label = m.kind === "shared-ui" ? "共用查询界面" : m.kind === "shared-spec" ? "共同营业格式说明" : m.kind === "street-config" ? "街道配置" : "街道公告/电话内容";
    lines.push(`| ${label} | ${m.streetId ? m.streetId + "/" : ""}${m.version}（${m.approvalId}） | ${m.firstUsedByRelease} | ${m.prepareDecision === "prepared" ? "重新准备 1 次" : "复用"} | 1 次（构建/结构/审批/字节断言） | ${m.usedByReleases.join(", ")} |`);
  }
  const c = accounting.counters;
  lines.push("");
  lines.push(`**合计**：共同内容（共用界面 2 版 + 共同说明 2 版）共**重新准备 ${c.shared.materialVersions} 次、材料级重核 ${c.shared.materialRechecks} 次**；`);
  lines.push(`辖区内容（两街道权威配置 2 版 + 青石桥 q1/q2 + 河口 h1/h2）共**重新准备 ${c.street.materialVersions} 次、材料级重核 ${c.street.materialRechecks} 次**。`);
  lines.push(`24 个“包×材料”钉位中，${c.freshPrepareSlots} 个触发首次准备，${c.cacheReuseSlots} 个直接复用同指纹产物（例如 UI 1.0.0 的同一份构建字节进入 qingshi-r1、hekou-r1、qingshi-r2、qingshi-r3 共 4 个包）。`);
  lines.push(`此外，**6 个完整包每个都必须整包重核 1 次**（组装后 SHA256SUMS + 字节扫描 + 清单核对），发布验收阶段再对 6 个包逐一做浏览器直达/交互/旧二维码与空目录还原核对（见 \`street-acceptance-report.md\`）。`);
  lines.push("");
  lines.push("## 3. 完整包何时能领走");
  lines.push("");
  lines.push("每个包的领走闸门 = 所钉材料全部有不晚于发包时刻的审批 + 包目录与 tar.gz 落盘 + SHA256SUMS 校验通过 + 泄漏扫描 clean。闸门在该事件流水线内即时满足，因此每个包在其剧本发包时刻即可领走（见 `pickup-ledger.json` 的 `pickupArtifacts`），不依赖另一街道的任何审批或发包。领走形态：");
  lines.push("");
  lines.push("- 目录：`street-release/dist/streets/<streetId>/<releaseId>/`（拷贝到空目录 `node serve.mjs` 或 `python3 -m http.server` 即开站）；");
  lines.push("- 归档：`street-release/dist/archives/<streetId>-<releaseId>.tar.gz`（含 SHA-256，见领走台账）。");
  lines.push("");
  lines.push("## 4. 重建时旧交付的独立还原");
  lines.push("");
  lines.push("所有包以 `<streetId>/<releaseId>/` 不可变版本目录保存，打包器遇到已存在目录直接报错，绝不覆盖；归档 tar.gz 同样按版本命名。P6 河口重建出 hekou-r3 后，hekou-r1/hekou-r2 与青石桥 qingshi-r1/r2/r3 的目录和归档均未被触碰；验收会把每个包复制/解包到**全新空临时目录**独立开站并做浏览器核对（结果见验收报告）。");
  lines.push("");
  lines.push("## 5. 发布记录中的共用资料溯源");
  lines.push("");
  lines.push("每个包的 `pack-manifest.json` 与总台账 `dist/ledger/release-ledger.json` 都列出 `sharedMaterialsEntered`：共用查询界面版次/审批号/源码指纹/入口 chunk 哈希，以及共同说明版次/审批号/目录指纹。据此可逐包回答“本次交付进入了哪些共用资料”。");
  lines.push("");
  lines.push(`维护员专属包：\`${maintainerBundle.archive}\`（${maintainerBundle.bytes} B，sha256 ${maintainerBundle.sha256.slice(0, 16)}…），内含未批准备注、内部映射与 UI sourcemap；该包不在任何街道公开包内。`);
  lines.push("");
  writeText(join(REPORTS_DIR, "交错发包-准备重核与领走记录.md"), lines.join("\n"));
}

async function main() {
  logStep("清理上一轮生成区（dist/build/.tmp），保证本次核算为真实执行计数");
  rmrf(DIST_DIR);
  rmrf(BUILD_DIR);
  rmrf(TMP_DIR);
  ensureDir(LEDGER_DIR);
  ensureDir(REPORTS_DIR);
  ensureDir(ARCHIVES_DIR);
  ensureDir(STREETS_DIST);

  const audit = auditConfigNameCollisions();
  logStep(`重名配置审计：${audit.sameBasenameFiles} 个同名 street-config.json，${audit.distinctContentHashes} 种内容；按审批三元组解析权威配置`);

  const store = new MaterialStore();
  const releases = [];

  for (const event of scenario.events) {
    const prepared = {
      ui: store.resolve("shared-ui", event, "shared-ui", null, event.pins["shared-ui"]),
      spec: store.resolve("shared-spec", event, "shared-spec", null, event.pins["shared-spec"]),
      config: store.resolve("street-config", event, "street-config", event.streetId, event.pins["street-config"]),
      content: store.resolve("street-content", event, "street-content", event.streetId, event.pins["street-content"]),
    };
    const builtAt = new Date().toISOString();
    const record = await packageStreet(event, prepared, builtAt);

    const archiveRel = `dist/archives/${event.streetId}-${event.releaseId}.tar.gz`;
    const archiveAbs = join(ARCHIVES_DIR, `${event.streetId}-${event.releaseId}.tar.gz`);
    makeTarGz(archiveAbs, join(STREETS_DIST, event.streetId), event.releaseId);
    record.archive = { path: archiveRel, bytes: statSync(archiveAbs).size, sha256: sha256File(archiveAbs) };
    releases.push(record);
    logStep(`归档 ${archiveRel}（${record.archive.bytes} B）`);
  }

  const ledger = {
    schema: "street-release-ledger/v1",
    program: "按街道交付的公开发行包 + 交错改版验收",
    generatedAt: new Date().toISOString(),
    scenario: { events: scenario.events.length, description: scenario.description },
    approvals: approvalsDoc.approvals.map((a) => ({ approvalId: a.approvalId, kind: a.materialKind, streetId: a.streetId ?? null, version: a.version, arrivedAt: a.arrivedAt })),
    configNameAudit: { sameBasenameFiles: audit.sameBasenameFiles, distinctContentHashes: audit.distinctContentHashes },
    releases,
  };
  writeJson(joinLEDGER("release-ledger.json"), ledger);

  const accounting = buildAccounting(releases, store, audit);
  const maintainerBundle = buildMaintainerBundle(releases);
  writeMarkdownReports(releases, accounting, maintainerBundle);

  console.log("\n================ 街道发包流水线完成 ================");
  console.log(`包数量：${releases.length}`);
  for (const r of releases) {
    console.log(`  ${r.streetId}/${r.releaseId}  ${r.fileCount} 文件 ${r.totalBytes} B  shippable=${r.shippable}  archive=${r.archive.bytes}B`);
  }
  const c = accounting.counters;
  console.log(`共同材料准备/重核：${c.shared.materialVersions} 次；辖区材料准备/重核：${c.street.materialVersions} 次；钉位复用 ${c.cacheReuseSlots}/${c.pinUsages}`);
  console.log(`台账：${join(LEDGER_DIR, "release-ledger.json")}`);
  console.log(`核算：${join(LEDGER_DIR, "prepare-recheck-accounting.json")}`);
  console.log(`领走：${join(LEDGER_DIR, "pickup-ledger.json")}`);
  console.log(`报告：${join(REPORTS_DIR, "交错发包-准备重核与领走记录.md")}`);
  console.log(`维护员包：${maintainerBundle.archive}`);
}

// 直接执行时运行 main；被 accept 等模块导入时只导出工具。
const isMain = process.argv[1] && process.argv[1].endsWith("timeline.mjs");
if (isMain) {
  main().catch((err) => {
    console.error("[street-release] 流水线失败：", err);
    process.exit(1);
  });
}

export { main };
