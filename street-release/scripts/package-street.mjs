/**
 * 按街道组装一个不可变的公开发行包。
 *
 * 安全与口径：
 * - 只复制明确登记/批准的材料：共用 UI 构建产物（仅 index.html + assets 下 js/css，不含 map）、
 *   共同说明（spec 目录白名单文件）、该街道权威 config 与批准 content、QR、开站脚本与说明；
 * - intake/ 下同名 street-config.json、maintainer/ 下备注与内部映射永远不进入包；
 * - 包内写 pack-manifest.json（含本次进入交付的共用材料清单与版本/审批/指纹）、SHA256SUMS；
 * - 组装后做字节级泄漏扫描与校验和自检，任一不过直接抛错（不产出“看似完成”的包）。
 */
import { existsSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import QRCode from "qrcode";
import {
  DIST_DIR,
  SR_DIR,
  STREETS_DIST,
  allFileRecords,
  copyFileSafe,
  ensureDir,
  fileRecord,
  scanPublicPackage,
  verifySha256Sums,
  writeJson,
  writeSha256Sums,
  writeText,
  logStep,
} from "./lib.mjs";

const PACKAGE_README = (ctx) => `# ${ctx.streetName} · 公开发行包 ${ctx.releaseId}

本目录是**按街道交付的自包含公开发行包**，可直接拷贝到任意空目录独立开站，不依赖本仓库、Node 模块、网络或其他街道的任何资料。

## 一键开站

方式一（包内自带零依赖 Node 服务器，推荐）：

\`\`\`sh
node serve.mjs 8090
# 浏览器打开 http://127.0.0.1:8090/
\`\`\`

方式二（Python 3）：

\`\`\`sh
python3 -m http.server 8090 --bind 127.0.0.1
\`\`\`

## 可用内容（验收已逐项核对）

- 辖区查询：首页搜索/浏览本街道 ${ctx.outletCount} 个辖区网点；点击网点进入详情，可查看地址、公开电话与营业时间。
- 旧二维码：\`qr/qr-manifest.json\` 与 \`qr/qr-*.svg|png\` 为该发行版的网点二维码，载荷为 \`${ctx.qrBaseUrl}/${ctx.releaseId}/#/store/<网点id>\`；扫码或直接访问 \`#/store/<id>\` 深链均可打开对应网点（哈希路由，任意静态托管无需回退配置）。
- 公开说明：根目录 \`public-notice.txt\` 与页面“公开说明”面板，对应共同营业格式说明 **${ctx.specDisplay}（${ctx.specRevision}，审批 ${ctx.specApproval}）**。
- 街道公告与公开电话：仅含经 ${ctx.streetApprover} 批准的本街道内容（辖区内容 ${ctx.contentVersion}，审批 ${ctx.contentApproval}）。
- 共用查询界面版本：${ctx.uiVersion}（${ctx.uiApproval}），其构建字节与其他钉住同一版次的街道包完全一致。

## 完整性与边界

- \`SHA256SUMS\`：全部文件的 SHA-256，可用 \`sha256sum -c SHA256SUMS\` 校验。
- \`pack-manifest.json\`：本次交付的完整台账，列明进入本包的每一项共用资料（名称/版次/审批号/源码指纹/产物哈希）与辖区资料。
- 本包不含任何 \`.map/.ts/.tsx\` 源码或调试映射、不含其他街道备注、不含维护员内部映射；发布验收扫描命中数为 0。
- 本包为不可变版本：后续改版会生成新的 \`<releaseId>\` 目录，本目录不被改写，旧二维码与旧入口可持续回访。

居民页面无需登录。
`;

/**
 * @param {object} event scenario.json 中的发包事件
 * @param {object} prepared { ui, spec, config, content } 已准备并通过材料级重核的材料记录
 * @param {string} builtAt 实际构建时间 ISO
 */
export async function packageStreet(event, prepared, builtAt) {
  const { streetId, releaseId } = event;
  const { ui, spec, config, content } = prepared;
  const pkgDir = join(STREETS_DIST, streetId, releaseId);
  const relPkg = `dist/streets/${streetId}/${releaseId}`;

  if (existsSync(pkgDir)) {
    throw new Error(`发行包目录已存在（不可变包禁止覆盖）：${relPkg}；如需重建请使用新 releaseId 或先清理 dist。`);
  }
  ensureDir(pkgDir);
  logStep(`组装包 ${relPkg}（${event.eventId}）：UI ${ui.version} + 说明 ${spec.version ?? spec.revision} + 辖区内容 ${content.version}`);

  const copied = [];

  // 1) 共用查询界面构建产物（白名单：index.html 与 assets 下 js/css；map 不复制）。
  const uiOutAbs = join(SR_DIR, ui.outDir);
  for (const f of ui.files) {
    if (f.path.endsWith(".map")) continue;
    const dst = join(pkgDir, f.path);
    copyFileSafe(join(uiOutAbs, f.path), dst);
    copied.push(f.path);
  }

  // 2) 共同营业格式说明：根目录公开说明 + data 结构化副本 + 完整说明文档。
  const specDirAbs = join(SR_DIR, spec.sourcePath);
  copyFileSafe(join(specDirAbs, "public-notice.txt"), join(pkgDir, "public-notice.txt"));
  copied.push("public-notice.txt");
  writeJson(join(pkgDir, "data", "shared-spec.json"), spec.data);
  copied.push("data/shared-spec.json");
  copyFileSafe(join(specDirAbs, "营业格式说明.md"), join(pkgDir, "营业格式说明.md"));
  copied.push("营业格式说明.md");

  // 3) 街道运行时数据（页面实际加载）+ 批准原件字节副本（溯源）。
  const runtimeStreet = {
    ...content.data,
    config: {
      streetId: config.data.streetId,
      displayName: config.data.displayName,
      shortName: config.data.shortName,
      jurisdictionLabel: config.data.jurisdictionLabel,
      publicServicePhone: config.data.publicServicePhone,
      qrBaseUrl: config.data.qrBaseUrl,
    },
    package: {
      streetId,
      releaseId,
      uiVersion: ui.version,
      specRevision: spec.data.revision,
      builtAt,
      scenarioAt: event.at,
    },
  };
  writeJson(join(pkgDir, "data", "street.json"), runtimeStreet);
  copied.push("data/street.json");
  copyFileSafe(join(SR_DIR, config.sourcePath), join(pkgDir, "data", "street-config.json"));
  copied.push("data/street-config.json");
  copyFileSafe(join(SR_DIR, content.sourcePath), join(pkgDir, "data", "street-content.json"));
  copied.push("data/street-content.json");

  // 4) 旧/现行二维码（每个辖区网点一个 SVG + PNG + 清单）。
  ensureDir(join(pkgDir, "qr"));
  const qrItems = [];
  for (const outlet of content.data.outlets) {
    const payload = `${config.data.qrBaseUrl}/${releaseId}/#/store/${outlet.id}`;
    const svg = await QRCode.toString(payload, { type: "svg", margin: 1, width: 320, color: { dark: "#0b4666", light: "#ffffff" } });
    const svgRel = `qr/qr-${outlet.id}.svg`;
    writeText(join(pkgDir, svgRel), svg);
    const pngBuf = await QRCode.toBuffer(payload, { type: "png", width: 640, margin: 1, color: { dark: "#0b4666", light: "#ffffff" } });
    const pngRel = `qr/qr-${outlet.id}.png`;
    writeFileSync(join(pkgDir, pngRel), pngBuf);
    const svgRec = fileRecord(pkgDir, svgRel);
    const pngRec = fileRecord(pkgDir, pngRel);
    qrItems.push({ outletId: outlet.id, outletName: outlet.name, payload, svg: svgRec, png: pngRec });
    copied.push(svgRel, pngRel);
  }
  const qrManifest = {
    schema: "street-qr-manifest/v1",
    streetId,
    releaseId,
    qrBaseUrl: config.data.qrBaseUrl,
    generatedAt: builtAt,
    note: "载荷哈希段 #/store/<outletId> 由包内查询界面直接处理；旧二维码随该不可变发行包永久保留。",
    items: qrItems,
  };
  writeJson(join(pkgDir, "qr", "qr-manifest.json"), qrManifest);
  copied.push("qr/qr-manifest.json");
  writeText(
    join(pkgDir, "qr", "二维码说明.txt"),
    `本目录为 ${config.data.displayName} ${releaseId} 的网点二维码。\n` +
      `每个二维码载荷为 ${config.data.qrBaseUrl}/${releaseId}/#/store/<网点id>；\n` +
      `在本发行包开站后，直接访问对应 #/store/<id> 深链即等于扫码到达该网点。\n` +
      `二维码图片同时提供 SVG（印刷）与 PNG（排版），清单见 qr-manifest.json（含 SHA-256）。\n`,
  );
  copied.push("qr/二维码说明.txt");

  // 5) 包内零依赖开站服务器与 README。
  copyFileSafe(join(SR_DIR, "scripts", "serve-package.mjs"), join(pkgDir, "serve.mjs"));
  copied.push("serve.mjs");
  writeText(
    join(pkgDir, "README-开站.md"),
    PACKAGE_README({
      streetName: config.data.displayName,
      releaseId,
      outletCount: content.data.outlets.length,
      qrBaseUrl: config.data.qrBaseUrl,
      specDisplay: spec.data.displayVersion,
      specRevision: spec.data.revision,
      specApproval: spec.data.approvalId,
      uiVersion: ui.version,
      uiApproval: ui.approvalId,
      contentVersion: content.data.version,
      contentApproval: content.data.approvalId,
      streetApprover: content.data.approvedBy,
    }),
  );
  copied.push("README-开站.md");

  // 6) 组装后先做泄漏闸门（manifest/SHA256SUMS 尚未写入）。
  const preScan = scanPublicPackage(pkgDir);
  if (!preScan.clean) {
    throw new Error(`包 ${relPkg} 泄漏扫描未通过：${JSON.stringify(preScan.signatureHits)} / ${preScan.forbiddenFiles}`);
  }

  // 7) pack-manifest：本次交付的发布记录（包内副本），列明进入本包的共用材料。
  const contentFiles = allFileRecords(pkgDir);
  const manifest = {
    schema: "street-package-manifest/v1",
    streetId,
    streetName: config.data.displayName,
    releaseId,
    eventId: event.eventId,
    scenarioAt: event.at,
    builtAt,
    packageDir: relPkg,
    deliveryScope: "按街道公开发行（仅本街道批准内容 + 钉住版次的共用资料）",
    sharedMaterialsEntered: [
      {
        role: "shared-query-ui",
        materialId: ui.materialId || "query-ui",
        version: ui.version,
        approvalId: ui.approvalId,
        sourcePath: ui.sourcePath,
        sourceFingerprint: ui.sourceFingerprint,
        entryChunk: ui.entryChunk,
        artifactFiles: ui.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 })),
        materialChecks: ui.checks,
      },
      {
        role: "shared-hours-format-spec",
        materialId: spec.data.specId,
        version: spec.data.version,
        revision: spec.data.revision,
        approvalId: spec.data.approvalId,
        sourcePath: spec.sourcePath,
        sourceFingerprint: spec.fingerprint,
        files: spec.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 })),
      },
    ],
    streetMaterials: [
      {
        role: "street-config",
        streetId,
        version: config.version,
        approvalId: config.data.configApprovalId,
        sourcePath: config.sourcePath,
        sourceFingerprint: config.fingerprint,
        data: { displayName: config.data.displayName, qrBaseUrl: config.data.qrBaseUrl },
      },
      {
        role: "street-content",
        streetId,
        version: content.data.contentVersion,
        approvalId: content.data.approvalId,
        approvedBy: content.data.approvedBy,
        sourcePath: content.sourcePath,
        sourceFingerprint: content.fingerprint,
        outlets: content.data.outlets.map((o) => o.id),
        announcements: content.data.announcements.map((a) => a.id),
        phones: content.data.phones.map((p) => p.id),
      },
    ],
    qr: { count: qrItems.length, items: qrItems.map((q) => ({ outletId: q.outletId, payload: q.payload, svgSha256: q.svg.sha256, pngSha256: q.png.sha256 })) },
    files: contentFiles,
    leakScan: preScan,
  };
  writeJson(join(pkgDir, "pack-manifest.json"), manifest);

  // 8) SHA256SUMS（覆盖含 pack-manifest 在内的全部文件）并自检。
  writeSha256Sums(pkgDir);
  const sums = verifySha256Sums(pkgDir);
  if (!sums.ok) throw new Error(`包 ${relPkg} SHA256SUMS 校验失败：${JSON.stringify(sums.mismatches)}`);

  const finalScan = scanPublicPackage(pkgDir);
  const finalFiles = allFileRecords(pkgDir);
  const totalBytes = finalFiles.reduce((s, f) => s + f.bytes, 0);

  const record = {
    schema: "street-release-record/v1",
    eventId: event.eventId,
    seq: event.seq,
    scenarioAt: event.at,
    builtAt,
    streetId,
    streetName: config.data.displayName,
    releaseId,
    trigger: event.trigger,
    packageDir: relPkg,
    packageAbs: pkgDir,
    pins: {
      "shared-ui": { version: ui.version, approvalId: ui.approvalId, action: ui.action ?? "prepared", sourceFingerprint: ui.sourceFingerprint },
      "shared-spec": { revision: spec.data.revision, version: spec.data.version, approvalId: spec.data.approvalId, action: spec.action ?? "prepared", sourceFingerprint: spec.fingerprint },
      "street-config": { version: config.version, approvalId: config.data.configApprovalId, action: config.action ?? "prepared", sourceFingerprint: config.fingerprint },
      "street-content": { version: content.data.contentVersion, approvalId: content.data.approvalId, action: content.action ?? "prepared", sourceFingerprint: content.fingerprint },
    },
    sharedMaterialsEntered: manifest.sharedMaterialsEntered.map((m) => ({ role: m.role, materialId: m.materialId, version: m.version ?? m.revision, approvalId: m.approvalId, sourceFingerprint: m.sourceFingerprint })),
    fileCount: finalFiles.length,
    totalBytes,
    files: finalFiles,
    qrCount: qrItems.length,
    qrPayloads: qrItems.map((q) => ({ outletId: q.outletId, payload: q.payload })),
    leakScan: finalScan,
    sha256Sums: sums,
    shippable: finalScan.clean && sums.ok,
  };
  logStep(`✓ ${relPkg} 完成：${finalFiles.length} 文件 / ${totalBytes} B；扫描 clean=${finalScan.clean}；校验和 ${sums.checked} 项全过`);
  return record;
}

// 供其他模块引用目录常量。
export { DIST_DIR };
