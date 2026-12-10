# 按街道公开发行包 · 发布验收结果

**结论：STREET_ACCEPTANCE_PASS**

- 开始：2026-12-10T20:50:17.779Z　结束：2026-12-10T20:50:49.544Z
- 环境：Node v22.14.0 / linux；Playwright 1.65.1；Chromium 131.0.6778.33（/home/node/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell）
- 验收方式：独立脚本 `street-release/scripts/accept.mjs`，只读取 dist 实际字节并驱动真实浏览器；不采信打包阶段自述。

## 1. 验收范围与剧本

覆盖题目要求的全部情形：两个街道（青石桥 qingshi、河口 hekou）交错改版 6 个包；只改共同营业格式说明后青石桥 r3 重新发包；包内实际字节（SHA-256/文件集/跨包一致性）；浏览器从直达与交互取得的内容；旧包在另一街道重建后仍可从归档独立还原回访；审批先后到达、互不阻塞；共同说明换版后河口旧包仍钉住 v1。

| 包 | 剧本时刻 | 界面 | 说明 | 辖区 | 文件数 | 包字节 | 归档字节 | 浏览器断言 | 浏览器加载字节 |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| qingshi/qingshi-r1 | 2026-12-01T09:00:00+08:00 | 1.0.0 | spec-1 | q1 | 19 | 235722 | 74423 | 39（败 0） | 201369 |
| hekou/hekou-r1 | 2026-12-02T10:00:00+08:00 | 1.0.0 | spec-1 | h1 | 19 | 235368 | 74484 | 39（败 0） | 201329 |
| qingshi/qingshi-r2 | 2026-12-03T15:00:00+08:00 | 1.0.0 | spec-1 | q2 | 19 | 236061 | 74639 | 39（败 0） | 201559 |
| hekou/hekou-r2 | 2026-12-05T16:00:00+08:00 | 1.1.0 | spec-1 | h1 | 19 | 236026 | 74734 | 41（败 0） | 201807 |
| qingshi/qingshi-r3 | 2026-12-08T11:00:00+08:00 | 1.0.0 | spec-2 | q2 | 19 | 236568 | 74500 | 39（败 0） | 201644 |
| hekou/hekou-r3 | 2026-12-09T15:00:00+08:00 | 1.1.0 | spec-2 | h2 | 19 | 237021 | 75147 | 41（败 0） | 202077 |

## 2. 准备/重核次数与领走时机（流水线核算，验收复核台账）

- 共同内容（共用查询界面 2 版 + 共同格式说明 2 版）：**重新准备 4 次、材料级重核 4 次**。
- 辖区内容（两街道权威配置 2 版 + 青石桥 q1/q2 + 河口 h1/h2）：**重新准备 6 次、材料级重核 6 次**。
- 24 个“包×材料”钉位中 10 个首次准备、14 个复用同指纹产物；6 个完整包各做 1 次整包字节闸门，并在本验收中各做 1 次真实浏览器全流程（另加 Python 开站与 4 个旧包解包回访）。
- 每个包在其事件审批齐备且自检通过的剧本时刻即可领走（目录 + tar.gz + SHA256SUMS + pack-manifest），不等待另一街道审批；逐包时间见 `dist/ledger/pickup-ledger.json`。

## 3. 安全边界：未批准备注与内部映射为零

对 6 个公开包逐文件按字节扫描 10 类签名（`FIXTURE-PRIVATE-`、重名陷阱标记、内部映射 ID、虚拟值班电话、`sourceMappingURL` 等）并检查 `.map/.ts/.tsx` 扩展名：

| 包 | 扫描文件 | 扫描字节 | 签名命中 | 源码/映射文件 | 结论 |
| --- | ---: | ---: | ---: | ---: | --- |
| qingshi-r1 | 19 | 235722 | 0 | 0 | ZERO ✓ |
| hekou-r1 | 19 | 235368 | 0 | 0 | ZERO ✓ |
| qingshi-r2 | 19 | 236061 | 0 | 0 | ZERO ✓ |
| hekou-r2 | 19 | 236026 | 0 | 0 | ZERO ✓ |
| qingshi-r3 | 19 | 236568 | 0 | 0 | ZERO ✓ |
| hekou-r3 | 19 | 237021 | 0 | 0 | ZERO ✓ |

维护员专属资料（两街道私有交接备注、`internal-mapping.json`、UI hidden sourcemap、冻结源码）只进入 `dist/maintainer/street-maintainer-materials.tar.gz`，不在任何街道包内。附件 fixture 的事故路径 `/R2/community-notes.txt` 在 G 检查中复现其匿名可取的事故形态，与本方案形成对照。

## 4. 浏览器核对要点（真实 Chromium headless）

每个包执行：直达 `/` 断言街道名/街道编号/UI 版次属性/说明版次与 v1·v2 标记/`public-notice.txt` HTTP 200 且含审批号/全部公告标题正文片段/全部公开电话/包版本元信息；交互输入网点名过滤、清空恢复、点击网点进入 `#/store/<id>` 详情、查看营业时间文本、返回列表；UI 1.1 包额外操作片区筛选下拉并断言过滤计数，UI 1.0 包断言无该控件；按 `qr-manifest.json` 对每个网点二维码载荷哈希逐一直达并核对网点名；扫描页面 DOM 无泄漏串；监听 `pageerror/console.error` 必须为空；记录同源资源实际加载字节并保存整页截图（`reports/screenshots/`）。

浏览器断言合计 **362 项，失败 0 项**。

## 5. 旧包回访与独立还原

- 6 个包的 tar.gz 全部通过归档 SHA-256 核对，并解包到 `street-release/.tmp/accept/extract/` 全新目录，与不可变版本目录逐文件哈希一致；
- 6 个包均复制到全新空目录、用包内 `serve.mjs` 开站完成浏览器全流程；
- 4 个旧包（qingshi-r1、qingshi-r2、hekou-r1、hekou-r2）额外从 tar 解包目录开站做紧凑浏览器回访（版次钉住 + 全部旧二维码深链）；
- qingshi-r3 另用 `python3 -m http.server` 从空目录开站并通过浏览器核对。

因此 P6 河口重建 hekou-r3 时，河口 r1/r2 与青石桥 r1/r2/r3 的旧交付均未被改写，可独立还原开站；共同说明 v2 批准后 hekou-r2 仍以 spec-1 文本回访。

## 6. 检查项明细

| ID | 检查 | 结果 | 耗时 | 证据/观察 |
| --- | --- | --- | --- | --- |
| A-qingshi-r1-sums | [字节] qingshi-r1 SHA256SUMS 逐文件核对 | PASS | 321ms | {"checked":18,"bytes":235722} |
| A-hekou-r1-sums | [字节] hekou-r1 SHA256SUMS 逐文件核对 | PASS | 277ms | {"checked":18,"bytes":235368} |
| A-qingshi-r2-sums | [字节] qingshi-r2 SHA256SUMS 逐文件核对 | PASS | 345ms | {"checked":18,"bytes":236061} |
| A-hekou-r2-sums | [字节] hekou-r2 SHA256SUMS 逐文件核对 | PASS | 303ms | {"checked":18,"bytes":236026} |
| A-qingshi-r3-sums | [字节] qingshi-r3 SHA256SUMS 逐文件核对 | PASS | 269ms | {"checked":18,"bytes":236568} |
| A-hekou-r3-sums | [字节] hekou-r3 SHA256SUMS 逐文件核对 | PASS | 265ms | {"checked":18,"bytes":237021} |
| B-qingshi-r1-archive-restore | [还原] qingshi-r1 tar.gz 哈希 + 空目录解包逐文件比对 | PASS | 809ms | {"files":19,"archiveBytes":74423} |
| B-hekou-r1-archive-restore | [还原] hekou-r1 tar.gz 哈希 + 空目录解包逐文件比对 | PASS | 830ms | {"files":19,"archiveBytes":74484} |
| B-qingshi-r2-archive-restore | [还原] qingshi-r2 tar.gz 哈希 + 空目录解包逐文件比对 | PASS | 723ms | {"files":19,"archiveBytes":74639} |
| B-hekou-r2-archive-restore | [还原] hekou-r2 tar.gz 哈希 + 空目录解包逐文件比对 | PASS | 619ms | {"files":19,"archiveBytes":74734} |
| B-qingshi-r3-archive-restore | [还原] qingshi-r3 tar.gz 哈希 + 空目录解包逐文件比对 | PASS | 573ms | {"files":19,"archiveBytes":74500} |
| B-hekou-r3-archive-restore | [还原] hekou-r3 tar.gz 哈希 + 空目录解包逐文件比对 | PASS | 573ms | {"files":19,"archiveBytes":75147} |
| C-shared-ui-byte-identity | [共用字节] 同 UI 版次入口 chunk 各包一致且等于构建产物 | PASS | 90ms | {"1.0.0":"72c2f550fe585a34","1.1.0":"ea3ac14fd41fcea5"} |
| C-spec-pin-groups | [共用字节] spec 版次分组（H-r2 仍 spec-1；Q-r3/H-r3 为 spec-2） | PASS | 31ms | {"qingshi-r1":"spec-1","hekou-r1":"spec-1","qingshi-r2":"spec-1","hekou-r2":"spec-1","qingshi-r3":"spec-2","hekou-r3":"spec-2"} |
| C-qr3-only-spec-change | [差异证明] qingshi-r3 相对 qingshi-r2 只改共同说明 | PASS | 91ms | {"contentDiffs":0,"uiChunk":"index-B9AQylDI.js"} |
| C-one-notice-only | [差异证明] q1→q2 与 h1→h2 剔除版本元数据后各仅一张告示正文变化 | PASS | 20ms | {"qDiffs":["announcements[1].body"],"hDiffs":["announcements[0].body"]} |
| D-qingshi-r1-leak-scan | [安全] qingshi-r1 公开包字节级泄漏扫描为零 | PASS | 217ms | {"files":19,"bytes":235722} |
| D-hekou-r1-leak-scan | [安全] hekou-r1 公开包字节级泄漏扫描为零 | PASS | 193ms | {"files":19,"bytes":235368} |
| D-qingshi-r2-leak-scan | [安全] qingshi-r2 公开包字节级泄漏扫描为零 | PASS | 205ms | {"files":19,"bytes":236061} |
| D-hekou-r2-leak-scan | [安全] hekou-r2 公开包字节级泄漏扫描为零 | PASS | 198ms | {"files":19,"bytes":236026} |
| D-qingshi-r3-leak-scan | [安全] qingshi-r3 公开包字节级泄漏扫描为零 | PASS | 214ms | {"files":19,"bytes":236568} |
| D-hekou-r3-leak-scan | [安全] hekou-r3 公开包字节级泄漏扫描为零 | PASS | 206ms | {"files":19,"bytes":237021} |
| E-qingshi-r1-browser | [浏览器] qingshi-r1 直达+交互+旧二维码+无报错 | PASS | 1668ms | {"assertions":39,"resourceBytes":201369} |
| E-hekou-r1-browser | [浏览器] hekou-r1 直达+交互+旧二维码+无报错 | PASS | 1828ms | {"assertions":39,"resourceBytes":201329} |
| E-qingshi-r2-browser | [浏览器] qingshi-r2 直达+交互+旧二维码+无报错 | PASS | 1763ms | {"assertions":39,"resourceBytes":201559} |
| E-hekou-r2-browser | [浏览器] hekou-r2 直达+交互+旧二维码+无报错 | PASS | 2151ms | {"assertions":41,"resourceBytes":201807} |
| E-qingshi-r3-browser | [浏览器] qingshi-r3 直达+交互+旧二维码+无报错 | PASS | 2104ms | {"assertions":39,"resourceBytes":201644} |
| E-hekou-r3-browser | [浏览器] hekou-r3 直达+交互+旧二维码+无报错 | PASS | 2651ms | {"assertions":41,"resourceBytes":202077} |
| E2-python-http-server | [开站] python3 -m http.server 从空目录服务 qingshi-r3 并浏览器核对 | PASS | 853ms | python3 http.server 开站成功；首页/公开说明/直达/二维码深链浏览器核对通过（31 项） |
| F-qingshi-r1-old-revisit | [旧包回访] qingshi-r1 从 tar 解包独立目录开站 | PASS | 997ms | {"spec":"spec-1","ui":"1.0.0","assertions":31} |
| F-qingshi-r2-old-revisit | [旧包回访] qingshi-r2 从 tar 解包独立目录开站 | PASS | 1024ms | {"spec":"spec-1","ui":"1.0.0","assertions":31} |
| F-hekou-r1-old-revisit | [旧包回访] hekou-r1 从 tar 解包独立目录开站 | PASS | 1173ms | {"spec":"spec-1","ui":"1.0.0","assertions":31} |
| F-hekou-r2-old-revisit | [旧包回访] hekou-r2 从 tar 解包独立目录开站 | PASS | 1219ms | {"spec":"spec-1","ui":"1.1.0","assertions":31} |
| G-fixture-reference | [附件复现] fixture 样本 R2 私有备注路径仍公开可取（事故对照） | PASS | 166ms | 已复现附件事故：/R2/community-notes.txt 匿名 200 返回河口私有交接备注；本方案 6 个街道包同类字节命中均为 0 |

## 7. 产物索引

- 总发布台账：`street-release/dist/ledger/release-ledger.json`（每包含 `sharedMaterialsEntered` 共用资料清单、文件哈希、归档哈希）
- 准备/重核核算：`street-release/dist/ledger/prepare-recheck-accounting.json`；人类可读：`street-release/reports/交错发包-准备重核与领走记录.md`
- 领走台账：`street-release/dist/ledger/pickup-ledger.json`
- 配置重名审计：`street-release/dist/ledger/config-name-audit.json`
- 本报告 JSON：`street-release/reports/street-acceptance-report.json`；截图：`street-release/reports/screenshots/`
- 可浏览门户：`npm run street:portal` → http://127.0.0.1:8090/
