# 维护员专属资料（不进入任何街道公开发行包）

本目录是“单独留给维护员的资料”的事实源：

- `private-notes/*-contact-notes.txt`：各街道柜台交接备注（含与题目 fixture 事故样本同形的 `FIXTURE-PRIVATE-HE` 字符串与虚拟值班电话），**未批准公开**；
- `internal-mapping.json`：街道别名 / 发行包 / 构建 chunk 的内部映射；
- 公用查询界面构建产生的隐藏 sourcemap（`build/query-ui-*/assets/*.map`）与 UI 冻结源码快照。

流水线只会把上述资料打入 `street-release/dist/maintainer/street-maintainer-materials.tar.gz`（维护员包），**不会**复制到 `dist/streets/<street>/<release>/`。发布验收对每个公开包做字节级签名扫描与文件扩展名扫描，要求未批准备注与内部映射命中数为 0、`.map/.ts/.tsx` 文件数为 0、`sourceMappingURL` 引用为 0。

> 对照事故：附件 fixture 的样本站点中 `samples/public/R2/community-notes.txt` 曾以 HTTP 200 公开返回 `FIXTURE-PRIVATE-HE: 河口柜台交接备注。`；本方案的按街道白名单打包从结构上消除该路径。
