import { existsSync } from "node:fs";
import { join } from "node:path";

export type BuildMode = "tsc" | "js" | "missing-tsconfig" | "missing-entry";

export interface StartPlan {
  entry: string;
  mode: "dist" | "source-js";
}

export function resolveBuildMode(cwd: string): BuildMode {
  if (existsSync(join(cwd, "tsconfig.json"))) return "tsc";
  if (existsSync(join(cwd, "src", "index.ts"))) return "missing-tsconfig";
  if (existsSync(join(cwd, "src", "index.js"))) return "js";
  return "missing-entry";
}

export function resolveStartPlan(cwd: string): StartPlan {
  for (const entry of ["dist/index.js", "dist/src/index.js"]) {
    if (existsSync(join(cwd, entry))) return { entry, mode: "dist" };
  }
  if (existsSync(join(cwd, "src", "index.js"))) {
    return { entry: "src/index.js", mode: "source-js" };
  }
  if (existsSync(join(cwd, "src", "index.ts")) || existsSync(join(cwd, "tsconfig.json"))) {
    throw new Error("未找到构建产物 dist/index.js，请先运行 `qqbot build`。");
  }
  throw new Error("未找到入口文件：请确认存在 src/index.ts（先运行 `qqbot build`）或 src/index.js。");
}
