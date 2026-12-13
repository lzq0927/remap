// 构建不带后端的静态版四步工作台，输出到 dist/static，可直接放到任意静态托管。
import { spawnSync } from "node:child_process";

const result = spawnSync(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "build",
    "--config",
    "apps/web/vite.config.ts",
  ],
  { stdio: "inherit", env: { ...process.env, VITE_STATIC: "1" } },
);
process.exit(result.status ?? 1);
