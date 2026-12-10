# 维修网点目录 —— 一键构建与运行镜像
# 多阶段不需要：镜像同时包含构建工具链、两版静态发布产物、值班台、分版维护包，
# 以及 Playwright Chromium（可供容器内执行发布验收/离线 UI 验证）。
FROM node:22-bookworm-slim

# 国内镜像源（题目环境已配置；其他网络环境也可正常访问官方源兜底）
ENV npm_config_registry=https://registry.npmmirror.com \
    PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    HOST=0.0.0.0 \
    PORT=8080 \
    DUTY_USER=duty \
    DUTY_PASS=duty123

WORKDIR /app

# 先装依赖（利用层缓存）；跳过 npm 阶段的浏览器下载，稍后用 playwright 统一安装
COPY package.json package-lock.json .npmrc ./
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm ci --no-audit --no-fund

# 安装与 playwright 1.65.1 匹配的 Chromium 及系统依赖（验收脚本使用）
RUN unset PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD && \
    npx playwright install --with-deps chromium

# 复制工程源码并构建：两版静态发布 site/、值班台 duty-dist/、维护包 maintenance/ 与 packs/
COPY . .
RUN npm run build:all && npm run finalize-packs

# 按街道公开发行：构建两版共用查询界面、执行两个街道交错改版剧本，
# 产出 6 个不可变街道公开包 + tar.gz + 发布台账/准备重核核算/领走记录 + 维护员专属包
# （street:timeline 只做 Vite 构建/打包/字节闸门，不需要浏览器；浏览器验收见 compose profile street-acceptance）
RUN npm run street:timeline

# 公开站点 + 值班台 + 鉴权维护资料服务器（默认 app 服务）；
# 街道交付门户由 compose 的 street-portal 服务启动：node street-release/scripts/portal.mjs
EXPOSE 8080
CMD ["node", "scripts/server.mjs"]
