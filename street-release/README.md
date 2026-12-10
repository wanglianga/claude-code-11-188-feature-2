# 按街道交付的公开发行包 · 发布流水线与验收（street-release）

网点目录每月把静态资料交给多个街道；**每个街道只能替换自己的公告和电话**，而查询界面与营业格式说明是两街道共用资料。本子系统把“按街道交付”做成可重复执行的流水线：输入是带审批台账的版本化材料，输出是**每个街道、每个版次一个不可变、可在空目录独立开站的公开发行包**，并产出字节级与真实浏览器的发布验收结果、准备/重核核算、领走台账与共用资料溯源记录。

配套题目附件 `../../task-input/fixture.zip` 的复现样本（本环境解包在 `/workspace/fixture-run`）：其 `samples/public/R2/community-notes.txt` 曾以 HTTP 200 公开返回 `FIXTURE-PRIVATE-HE: 河口柜台交接备注。`——即“另一街道的联系人备注出现在公共交付中”的事故形态。本流水线用**白名单取件 + 字节扫描零命中 + 不可变版本包**从结构上消除该问题。

## 1. 两个街道与材料模型

| 角色 | 标识 | 说明 |
| --- | --- | --- |
| 青石桥街道 | `qingshi` | 2 个辖区网点（青石桥主网点、青石桥南网点）；内容 q1→q2（q2 仅改 1 张告示） |
| 河口街道 | `hekou` | 2 个辖区网点（河口主网点、河口码头网点）；内容 h1→h2（h2 仅改 1 张告示）；与 fixture 的 `R2-HE`/HE 备注同世界观 |
| 共用查询界面 | `shared-ui` `query-ui@1.0.0 / 1.1.0` | 同一份 React+Vite 源码按版次冻结、真实构建；1.1.0 新增辖区片区筛选；同版次产物字节在各街道包中完全一致 |
| 共同营业格式说明 | `shared-spec` `spec-1 / spec-2` | 两街道共同发布的格式口径与 `public-notice.txt`；spec-2 新增周末写法；各包钉住具体版次 |
| 街道配置 | `street-config` `cfg-1` | 每街道唯一权威 `config.json`（streetId/名称/QR 基址/审批号） |
| 街道内容 | `street-content` q1/q2、h1/h2 | 仅本街道批准的公告、公开电话、辖区网点（地址/电话/营业时间） |
| 维护员资料 | `registry/maintainer/` | 未批准备注、内部别名映射、UI hidden sourcemap、源码快照——只进维护员 tar 包 |

**重名街道配置陷阱**：`registry/streets/*/intake/` 下有 4 个同名 `street-config.json`（旧 2025 件、归档件、错放到 hekou 目录的 qingshi 件、夹带 HE 私人备注的旧备份），内容哈希各不相同。流水线**只按 `registry/materials.json` 登记 + `approvals.json` 批准的权威 `config.json` 取件**，选择依据是 `(streetId, approvalId, sha256)` 三元组，从不按文件名/显示名 glob。审计结果：`dist/ledger/config-name-audit.json`。

**审批与发包解耦**：`registry/approvals.json` 记录每个材料版次审批到达时间；`registry/scenario.json` 记录 6 个发包事件，每个事件显式钉住 4 个材料版次。引擎校验“审批到达 ≤ 发包时刻”，但一个街道发包不引用、不等待另一街道的任何审批。

## 2. 交错改版剧本（验收覆盖的时间线）

| 事件 | 剧本时刻 | 包 | 界面 | 说明 | 辖区内容 | 变化性质 |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | 2026-12-01 09:00 | `qingshi-r1` | 1.0.0 | spec-1 | q1 | 青石桥首次发包 |
| P2 | 2026-12-02 10:00 | `hekou-r1` | 1.0.0 | spec-1 | h1 | 河口首次发包 |
| P3 | 2026-12-03 15:00 | `qingshi-r2` | 1.0.0 | spec-1 | q2 | **青石桥仅改一张告示**（审批 14:00 到达），不等待 UI 更新审批 |
| P4 | 2026-12-05 16:00 | `hekou-r2` | **1.1.0** | spec-1 | h1 | 共用界面更新审批（15:00）到达后河口先采用 |
| P5 | 2026-12-08 11:00 | `qingshi-r3` | 1.0.0 | **spec-2** | q2 | **只改共同说明**：相对 r2 辖区内容 0 差异、UI chunk 同哈希，仅说明与台账/校验和变化 |
| P6 | 2026-12-09 15:00 | `hekou-r3` | 1.1.0 | spec-2 | h2 | 河口重建（仅改一张告示 + 采用 spec-2）；此时旧包全部保留 |

关键断言：共同说明 v2 批准后，**`hekou-r2` 仍钉住 spec-1**（旧已批准内容继续回访）；P6 重建不触碰任何旧目录/归档。

## 3. 每个公开包的形态（空目录独立开站）

```
dist/streets/<streetId>/<releaseId>/
├── index.html                # 共用查询界面构建入口（相对路径 base './'）
├── assets/index-<hash>.js    # 共用 UI 产物（无 sourceMappingURL；map 不复制）
├── assets/index-<hash>.css
├── public-notice.txt          # 钉住版次的共同公开说明（HTTP 可直接取）
├── 营业格式说明.md             # 共同说明完整文档
├── data/
│   ├── street.json            # 页面运行时数据（本街道批准内容 + 配置 + 包版本钉点）
│   ├── shared-spec.json      # 钉住的共同说明结构化数据
│   ├── street-config.json     # 权威配置批准原件字节副本
│   └── street-content.json    # 批准内容版本原件字节副本
├── qr/
│   ├── qr-<outletId>.svg/.png  # 每个辖区网点的旧/现行二维码
│   ├── qr-manifest.json        # 载荷（…/<releaseId>/#/store/<id>）+ 哈希
│   └── 二维码说明.txt
├── serve.mjs                  # 零依赖 Node 静态服务器（随包交付）
├── README-开站.md              # 开站与内容说明
├── pack-manifest.json         # 发布记录：进入本包的共用材料清单（版次/审批/指纹/产物哈希）
└── SHA256SUMS                 # 全包文件校验和（sha256sum -c 可验）
```

开站（把包目录拷到任意空目录后）：

```sh
node serve.mjs 8090                 # 包内自带，零依赖
# 或
python3 -m http.server 8090 --bind 127.0.0.1
# 浏览器 http://127.0.0.1:8090/
```

居民页面无需登录。哈希路由 `#/store/<网点id>` 使任意静态托管无需 SPA 回退；扫码等价于直达该深链。

## 4. 命令

在仓库根目录（依赖已 `npm ci`；浏览器验收用 Playwright + 已缓存 Chromium）：

```sh
npm run street:timeline   # 清理生成区 → UI 构建 → 6 包组装/闸门 → 台账/核算/领走/维护员包
npm run street:accept     # 独立验收：字节/还原/泄漏 + Playwright 浏览器矩阵（写报告，退出码表结论）
npm run street:all        # 以上两步顺序执行（一键复现全部交付与验收）
npm run street:portal     # 交付门户 http://127.0.0.1:8090/（浏览包/台账/报告/下载归档）
```

也可直接：`node street-release/scripts/timeline.mjs`、`node street-release/scripts/accept.mjs`。

Docker：`docker compose up --build street-portal`（镜像构建内已执行 `street:timeline`；门户在 8090）；容器内跑浏览器验收：`docker compose --profile street-acceptance run --rm street-acceptance`。

## 5. 验收产物与实际结果

- `reports/street-acceptance-report.json` / `street-acceptance-report.md`：全部检查项、浏览器断言、字节数、环境、结论 `STREET_ACCEPTANCE_PASS`；截图 `reports/screenshots/`。
- `dist/ledger/release-ledger.json`：6 个发布记录（每包 `sharedMaterialsEntered` 证明哪些共用资料进入本次交付 + 全文件哈希 + 归档哈希）。
- `dist/ledger/prepare-recheck-accounting.json` 与 `reports/交错发包-准备重核与领走记录.md`：准备/重核次数核算。
- `dist/ledger/pickup-ledger.json`：每包审批到达→发包→闸门→可领走产物。
- `dist/ledger/config-name-audit.json`：重名配置审计。
- `dist/archives/<street>-<release>.tar.gz`：6 个可领走完整包归档；`dist/maintainer/street-maintainer-materials.tar.gz`：维护员专属包。

**本次环境实际执行结果以验收报告为准**（`npm run street:all` 真实运行；本 README 不预填未执行的结论）。验收脚本对每个包做：SHA256SUMS 逐文件核对、tar 解包到全新空目录逐文件比对、跨包共用 chunk 字节一致性、差异路径证明、10 类泄漏签名字节扫描（要求 0）、Playwright Chromium 直达+交互+旧二维码深链+DOM 泄漏+页面错误检查、Python 开站抽查、4 个旧包 tar 解包回访、fixture 事故路径复现对照。

## 6. 设计要点（为什么这样能满足题目）

1. **按街道物理隔离交付**：每包是白名单装配的完整站点，不含注册表/其他街道数据/维护员资料；包内所有路径相对，拷到空目录即可开站。
2. **共用资料版本化 + 包级钉版**：共用 UI/说明各自有不可变版次与内容指纹；同一版次只准备/重核一次，多包复用同一字节产物（核算可查 14/24 钉位复用）；新审批永不改写旧包。
3. **不可变版本目录 + 归档**：重建只新增 `<releaseId>`，打包器对已存在目录直接报错；旧包目录与 tar 均可独立还原（验收从解包目录开站回访）。
4. **发布记录可溯源**：包内 `pack-manifest.json` 与总台账都列出 `sharedMaterialsEntered`（名称/版次/审批号/源码指纹/产物 SHA-256），并配领走台账与核算报告回答“准备/重核多少次、何时领走”。
5. **零泄漏是可执行断言**：不是约定，而是流水线闸门 + 独立验收双重字节扫描；未批准备注、私有电话、内部映射 ID、`.map/.ts/.tsx`、`sourceMappingURL` 在公开包中命中必须为 0。
