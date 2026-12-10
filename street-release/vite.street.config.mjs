/**
 * 两个街道共用查询界面的 Vite 构建配置。
 * 通过环境变量指定冻结源码目录（STREET_UI_ROOT）与产物目录（STREET_UI_OUT），
 * 使 ui-1.0.0 / ui-1.1.0 各自独立构建、产物字节可按版次固化复用。
 * base './' 保证产物可放在任意静态目录（含 /packages/<street>/<release>/ 子路径）。
 * sourcemap 'hidden'：生成映射供维护员包使用，但公开 JS 不追加 sourceMappingURL。
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const root = process.env.STREET_UI_ROOT;
const outDir = process.env.STREET_UI_OUT;

if (!root || !outDir) {
  throw new Error("vite.street.config.mjs 需要 STREET_UI_ROOT 与 STREET_UI_OUT 环境变量");
}

export default defineConfig({
  base: "./",
  root,
  plugins: [react()],
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: "hidden",
    target: "es2020",
    chunkSizeWarningLimit: 1200,
  },
});
