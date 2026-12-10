# 维修网点目录 · 按街道公开发行包 + 发布验收（React/TypeScript/Vite + 零依赖打包/验收流水线）

网点目录每月把静态资料交给多个街道，**各街道只能替换自己的公告和电话**；查询界面与营业格式说明是两街道共用资料。本工程在同一仓库内提供一套可重复执行的**按街道交付流水线**：以带审批台账的版本化材料为输入，为青石桥（`qingshi`）、河口（`hekou`）两个街道各产出**不可变、可在空目录独立开站的公开发行包**，并用独立验收脚本核对包内实际字节、真实浏览器直达/交互内容、旧二维码深链、跨包共用字节、泄漏零命中与旧包还原回访。

> 题面附件 `fixture.zip` 的复现样本已在本容器解包到 `/workspace/fixture-run` 并实际运行：其 `samples/public/R2/community-notes.txt` 匿名 HTTP 200 返回 `FIXTURE-PRIVATE-HE: 河口柜台交接备注。`，正是“另一街道联系人备注混入公共交付”的事故形态。本方案的白名单打包 + 字节扫描 + 不可变版本包从结构上消除该问题；验收 G 项每次复现该事故对照。

## 1. 本次交付物（均已在本环境实际生成并通过验收）

| 交付物 | 位置 | 说明 |
| --- | --- | --- |
| 6 个街道公开发行包（目录） | `street-release/dist/streets/<streetId>/<releaseId>/` | qingshi-r1/r2/r3、hekou-r1/r2/r3；每包 19 文件、约 235–237 KB，自包含可开站 |
| 6 个完整包归档 | `street-release/dist/archives/<streetId>-<releaseId>.tar.gz` | 可直接领走；SHA-256 见领走台账 |
| 发布验收结果 | `street-release/reports/street-acceptance-report.{json,md}`（顶层副本 `reports/street-release-acceptance.json`、`reports/street-release-验收报告.md`） | 结论 `STREET_ACCEPTANCE_PASS`：34 项检查全过、362 项汇总浏览器断言 0 失败（Python 抽查内断言另计） |
| 交错发包核算 | `street-release/reports/交错发包-准备重核与领走记录.md`、`street-release/dist/ledger/prepare-recheck-accounting.json` | 共同/辖区材料各准备重核次数、钉位复用、每包领走时机 |
| 总发布台账 | `street-release/dist/ledger/release-ledger.json` | 每个发布记录的 `sharedMaterialsEntered`（哪些共用资料进入本次交付：版次/审批/指纹/产物哈希）+ 全文件哈希 |
| 领走台账 | `street-release/dist/ledger/pickup-ledger.json` | 审批到达 → 发包 → 闸门 → 目录/归档/SHA256SUMS |
| 重名配置审计 | `street-release/dist/ledger/config-name-audit.json` | 4 个同名 `street-config.json` 的哈希与权威选择三元组 |
| 维护员专属包 | `street-release/dist/maintainer/street-maintainer-materials.tar.gz` | 未批准备注、内部映射、UI sourcemap、源码快照；**不进入任何街道包** |
| 浏览器证据截图 | `street-release/reports/screenshots/<releaseId>-direct.png` | 6 个包直达首页整页截图 |
| 浏览门户 | `npm run street:portal` → http://127.0.0.1:8090/ | 包/台账/报告/归档索引，可直接打开任一街道包站点 |
| 一键 Docker | `Dockerfile`、`docker-compose.yml`（新增 `street-portal`、`street-acceptance`） | 镜像构建内执行 `street:timeline`；compose 同时启动旧目录站 8080 与街道门户 8090 |

子系统完整说明见 [`street-release/README.md`](street-release/README.md)。

## 2. 场景与交错改版剧本

两个街道共用同一查询界面（`query-ui@1.0.0 → 1.1.0`，1.1 新增辖区片区筛选）与共同营业格式说明（`hours-format spec-1 → spec-2`，spec-2 新增周末写法）。街道各有权威配置与版本化内容：青石桥 q1→q2（仅 `qs-notice-2` 一张告示更新），河口 h1→h2（仅 `hk-notice-1` 一张告示更新）。审批到达与发包事件全部登记在 `street-release/registry/approvals.json` 与 `scenario.json`：

| 事件 | 时刻（剧本） | 包 | 界面 | 说明 | 辖区内容 | 要点 |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | 12-01 09:00 | `qingshi-r1` | 1.0.0 | spec-1 | q1 | 青石桥首次发包 |
| P2 | 12-02 10:00 | `hekou-r1` | 1.0.0 | spec-1 | h1 | 河口首次发包（共用同版材料字节） |
| P3 | 12-03 15:00 | `qingshi-r2` | 1.0.0 | spec-1 | q2 | 青石桥仅改一张告示；UI 更新审批（12-05）未到，**不等待** |
| P4 | 12-05 16:00 | `hekou-r2` | **1.1.0** | spec-1 | h1 | 共用界面更新审批到达后河口先采用；不等青石桥 |
| P5 | 12-08 11:00 | `qingshi-r3` | 1.0.0 | **spec-2** | q2 | **只改共同说明**：与 r2 相比辖区内容 0 差异、UI chunk 同哈希 |
| P6 | 12-09 15:00 | `hekou-r3` | 1.1.0 | spec-2 | h2 | 河口重建（一张告示 + 新说明）；旧包全部保留 |

验收据此核对题目关心的计数与时机（实测，来自 `prepare-recheck-accounting.json`）：

- **共同内容重新准备/重核各 4 次**：共用界面 2 个版次、共同说明 2 个版次，每版准备时做一次材料级重核（UI 真实 Vite 构建 + 产物字节版次断言；说明结构/审批/文本校验）。
- **辖区内容重新准备/重核各 6 次**：两街道权威配置各 1 版 + 青石桥 q1/q2 + 河口 h1/h2。
- 24 个“包×材料”钉位中 **10 个首次准备、14 个复用同指纹产物**（如 UI 1.0.0 的同一份 `assets/index-B9AQylDI.js` 字节进入 qingshi-r1、hekou-r1、qingshi-r2、qingshi-r3 共 4 个包，SHA-256 一致）。
- **6 个完整包每个都必须整包重核 1 次**（SHA256SUMS + 字节泄漏扫描 + 清单），验收再对 6 包各做一次真实浏览器全流程，并加 Python 开站抽查与 4 个旧包 tar 解包回访。
- **完整包何时领走**：所钉材料审批齐备（审批时刻 ≤ 发包时刻）且组装/校验和/泄漏闸门通过，该包在其事件时刻即可领走目录与 tar.gz；不依赖另一街道任何审批（`pickup-ledger.json` 逐包记录最后一项所需审批时间与闸门）。
- **共同说明更新时仍有街道用旧版**：spec-2 批准后 `hekou-r2` 仍钉 spec-1（浏览器断言其显示“营业格式说明 v1（spec-1，APR-SPEC-1）”），P6 的 hekou-r3 才换版。
- **重建时旧交付独立还原**：包为不可变版本目录（打包器遇已存在目录直接报错），6 个 tar 均解包到全新空目录逐文件哈希一致；qingshi-r1/r2、hekou-r1/r2 从解包目录开站通过浏览器回访，P6 后另一街道与本街道旧包均未被改写。

**重名配置**：`registry/streets/*/intake/` 下有 4 个同名 `street-config.json`（过期旧件、归档件、错放到 hekou 的 qingshi 件、夹带 HE 私人备注的备份），内容哈希 4 种。流水线只取 `materials.json` 登记且 `approvals.json` 批准的权威 `config.json`，按 `(streetId, approvalId, sha256)` 解析，不按文件名/显示名猜测。

**零泄漏口径（可执行断言，非约定）**：每个公开包逐文件按字节扫描 10 类签名（`FIXTURE-PRIVATE-`、`DUPNAME_TRAP_`、`INTERNAL_MAP_STREET_ALIAS`、虚拟值班电话、`sourceMappingURL` 等）并拒绝 `.map/.ts/.tsx`；验收另在真实浏览器 DOM 与 HTTP 层探测 `/community-notes.txt`（必须 404 且无泄漏串）。6 包结果均为命中 0、违禁文件 0；sourcemap 以 `hidden` 生成且只进维护员包。

## 3. 本地启动与验证（Node 22 + npm；浏览器自动探测缓存 Chromium）

环境固定入口：`/opt/node-22/bin/node`（v22.14.0）、`/opt/node-22/bin/npm`（10.9.2）、Python 3.12。依赖源已配置 npmmirror。

```sh
# 1) 安装依赖（package-lock.json 已随仓库；Playwright 浏览器可用本机缓存，可跳过其下载）
npm ci
# 若环境无 Playwright 浏览器缓存：npm ci 后执行 npx playwright install chromium
# 本容器实测：playwright@1.65.1 + 缓存的 chromium_headless_shell-1148（Chromium 131.0.6778.33）自动命中

# 2) 一键复现：清理生成区 → 构建两版共用 UI → 执行交错剧本产出 6 包/台账/核算/归档/维护员包
#    → 独立验收（字节 + 还原 + 泄漏 + Playwright 浏览器矩阵 + Python 抽查 + 旧包回访 + fixture 对照）
npm run street:all
# 期望末尾：验收结论：STREET_ACCEPTANCE_PASS；检查项 34（PASS 34 / FAIL 0 / SKIP 0）；汇总浏览器断言 362 项失败 0；退出码 0

# 也可分步：
npm run street:timeline   # 仅打包与台账（无需浏览器，约 10 秒）
npm run street:accept     # 仅跑验收（要求 dist 已由 timeline 生成）
npm run street:portal     # 交付门户 http://127.0.0.1:8090/
```

**直接开任一街道包（验证“空目录独立开站”）**——把包目录或 tar.gz 拷到任意空目录：

```sh
# 方式 A：包内自带零依赖服务器
cp -r street-release/dist/streets/hekou/hekou-r2 /tmp/empty-site && cd /tmp/empty-site
node serve.mjs 8090            # 打开 http://127.0.0.1:8090/

# 方式 B：Python
python3 -m http.server 8090 --bind 127.0.0.1

# 校验完整性
sha256sum -c SHA256SUMS
```

居民页面无需登录。功能路径：首页浏览/搜索辖区网点 → 点网点进入 `#/store/<id>` 详情（地址/电话）→「查看营业时间」；或直接访问 `qr/qr-manifest.json` 中任一载荷的哈希段（如 `http://127.0.0.1:8090/#/store/hekou-dock`）模拟扫码。

### 测试账号

- **街道公开发行包与 8090 交付门户：无需账号**（公开交付物本就面向居民；门户是本机交付索引）。
- 仓库同时保留本批次 0-1 交付的**总部目录站 + 值班台**（见第 6 节，`npm start` → http://127.0.0.1:8080/duty/）：测试账号 `duty` / `duty123`（可用 `DUTY_USER`/`DUTY_PASS` 覆盖）。

## 4. 验证方式与本次实际结果

`npm run street:all` 在本任务容器（Linux、Node v22.14.0、Playwright 1.65.1、Chromium 131.0.6778.33 headless shell、Python 3.12）**完整执行并退出码 0**，最新一次结论见 `street-release/reports/street-acceptance-report.json`：

- **A 字节/校验和**：6 包 `SHA256SUMS` 逐项核对通过（每包 18 条校验记录，含 pack-manifest），manifest 内文件哈希全部一致。
- **B 归档还原**：6 个 tar.gz 归档 SHA-256 与台账一致；解包到 `street-release/.tmp/accept/extract/<release>/` 全新空目录后，与不可变版本目录的文件集合及每个文件 SHA-256 完全一致。
- **C 共用字节/差异**：同 UI 版次跨包入口 chunk 哈希唯一且等于 `build/` 产物（UI 1.0.0 `index-B9AQylDI.js`、UI 1.1.0 `index-CoXZufji.js`，CSS 同为 `index-tbbqjM4P.css`）；spec 钉版分组正确；qingshi-r3 vs r2 批准辖区内容 0 路径差异、UI JS 同哈希、仅说明文本换版；q1→q2、h1→h2 剔除版次元数据后各仅一张告示正文变化。
- **D 泄漏扫描**：6 包各扫描 19 文件、约 23.5 万字节，签名命中 0、`.map/.ts/.tsx` 0。
- **E 真实浏览器**：6 包各从全新空目录副本经包内 `serve.mjs` 开站，完成直达断言（街道名/编号、UI 版次属性、spec v1/v2 标记与审批号、`public-notice.txt` HTTP 200、全部公告标题正文、全部电话、包元信息）、交互断言（关键词过滤/清空、网点详情、营业时间、返回；1.1 片区筛选计数与复位；1.0 无筛选控件）、每个网点旧二维码哈希深链、PNG/SVG 实体、DOM 无泄漏串、HTTP `/community-notes.txt` 必须 404 且无泄漏串、`pageerror/console.error` 为空；另用 `python3 -m http.server` 抽查 qingshi-r3 通过。汇总计入报告的浏览器断言共 362 项全部通过（6 个全流程包 + 4 个 tar 旧包回访中的断言；Python 抽查的断言计入 E2 检查明细）。
- **F 旧包回访**：qingshi-r1/r2、hekou-r1/r2 从 tar 解包目录开站完成紧凑浏览器核对（含全部旧二维码深链），hekou-r2 确认仍为 spec-1 / UI 1.1.0。
- **G 附件对照**：实际启动 `/workspace/fixture-run/samples/public`，确认 `/R2/community-notes.txt` 返回 200 且含 `FIXTURE-PRIVATE-HE`（事故复现）。
- 门户 `/api/state` 与各路由（首页、包站点、pack-manifest、tar 下载）已用 curl 实测 200。

> 诚实说明：本容器内**没有 Docker CLI/守护进程**（`docker`/`podman` 均不可用），因此未实际构建 Docker 镜像；`Dockerfile` 中构建步骤（`npm ci`、`npm run build:all`、`npm run finalize-packs`、`npm run street:timeline`、`npx playwright install --with-deps chromium`）与本机已实测命令同源，`docker compose up --build street-portal` 为交付的一键启动方式。

## 5. Docker 一键启动

```sh
docker compose up --build            # app（旧目录+值班台）: http://localhost:8080；street-portal（街道交付门户）: http://localhost:8090
# 仅街道门户：docker compose up --build street-portal
# 容器内跑街道浏览器验收：docker compose --profile street-acceptance run --rm street-acceptance
```

`street-portal` 镜像在构建阶段已执行 `street:timeline`（含 6 包与台账），启动后直接服务 `street-release/dist` 与 `reports/`；街道包本身也可从门户下载 tar.gz 后在任意空目录用 `node serve.mjs` 或 `python3 -m http.server` 开站。

## 6. 仓库中保留的 0-1 目录/值班系统（本批次基线，仍可运行）

仓库根的 React+Vite 居民目录（R1 旧二维码版 / R2 当前版、4 网点、哈希路由、二维码）、总部值班台 `/duty/`（登录、浏览器内 sourcemap 查错、验收记录、资料计量）、分版维护包与既有 `reports/`、`corrections/` 是本批次 0-1 交付与后续更正演练产物；其命令保持不变：

```sh
npm run build:all     # 构建 site/、duty-dist/、maintenance/、packs/
npm start             # 总部服务器 http://127.0.0.1:8080（公开站点 + /duty/，账号 duty/duty123）
npm run accept        # 旧双版发布验收（Playwright）
npm run verify        # 旧系统一键全量流水线
```

街道发行子系统是**新增的独立一层**（`street-release/` 自含注册表、脚本、产物与报告），不依赖 `corrections/` 等其他迭代产物；根 `package.json` 仅新增 `street:*` 脚本。旧系统的既有报告见 `reports/验收记录.md`、`reports/acceptance-report.json` 等。

## 7. 目录结构（街道子系统）

```
street-release/
├── README.md                     # 子系统完整说明
├── vite.street.config.mjs        # 共用 UI 版次构建配置（base './'、hidden sourcemap）
├── registry/                      # 事实源（全部输入材料 + 审批/剧本/台账）
│   ├── approvals.json             # 10 条审批到达记录
│   ├── scenario.json             # 6 个交错发包事件与钉版
│   ├── materials.json             # 材料台账（路径/版次/审批）
│   ├── shared/query-ui/ui-1.0.0|ui-1.1.0/   # 两版冻结 React 源码（真实构建）
│   ├── shared/hours-spec/spec-1|spec-2/     # 共同营业格式说明 + public-notice
│   ├── streets/qingshi|hekou/
│   │   ├── config.json           # 唯一权威配置
│   │   ├── content-q1|q2.json、content-h1|h2.json
│   │   └── intake/...            # 重名配置陷阱（4 个同名文件，流水线不读取）
│   └── maintainer/               # 维护员专属：私有备注、内部映射（只进维护员包）
├── scripts/
│   ├── lib.mjs                   # 哈希/扫描/校验和/tar/HTTP 工具
│   ├── build-ui.mjs              # 共用 UI 版次构建 + 指纹缓存 + 字节版次重核
│   ├── package-street.mjs        # 白名单组装不可变包 + QR + manifest + 闸门
│   ├── timeline.mjs              # 剧本执行：审计→准备核算→6 包→归档→台账→维护员包
│   ├── accept.mjs                # 独立发布验收（34 检查 + Playwright 矩阵）
│   ├── portal.mjs                # 8090 交付门户
│   └── serve-package.mjs         # 随包零依赖开站服务器（复制为包内 serve.mjs）
├── build/                         # 共用产物缓存（UI 构建 + maps，gitignore）
├── dist/
│   ├── streets/<street>/<release>/   # 6 个公开包
│   ├── archives/*.tar.gz              # 6 个领走归档
│   ├── ledger/                        # release-ledger / accounting / pickup / config-audit
│   └── maintainer/                    # 维护员专属 tar
└── reports/                       # 验收 JSON/MD、核算 MD、截图
```

## 8. 安全边界小结

- 公开包 = 白名单装配：仅共用 UI 的 `index.html`+`assets/*.js|css`（无 map、无 sourceMappingURL）、钉版共同说明、本街道权威 config/content（批准原件 + 运行时 JSON）、二维码与开站文件。
- 未批准的街道交接备注、私有电话、内部别名/ chunk 映射、sourcemap、源码快照只存在于 `registry/maintainer/` 与维护员 tar；公开包字节扫描与浏览器/HTTP 探测均为零。
- 版本包不可变、按版次目录 + 归档留存；任何重建只新增版本，旧交付可独立还原回访。
- 8090 门户与 8080 总部服务器的鉴权口径不同：街道门户是本机/受控交付索引（其 `/maintainer/` 路由在生产部署时应像旧总部 `/maintenance/` 一样加 HttpOnly 会话门禁或仅内网暴露）；居民包本身不含任何凭据或总部地址。
