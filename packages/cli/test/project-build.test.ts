import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBuildMode, resolveStartPlan } from "../src/project-build.js";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const tscBin = join(root, "node_modules", "typescript", "bin", "tsc");

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "qqbot-kit-build-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("project build/start resolution", () => {
  it("builds TypeScript projects with tsconfig", async () => {
    await writeFile(join(dir, "tsconfig.json"), "{}");
    expect(resolveBuildMode(dir)).toBe("tsc");
  });

  it("reports missing tsconfig for TypeScript entry", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "index.ts"), "export {};");
    expect(resolveBuildMode(dir)).toBe("missing-tsconfig");
  });

  it("skips build for plain JavaScript projects", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "index.js"), "export {};");
    expect(resolveBuildMode(dir)).toBe("js");
    expect(resolveStartPlan(dir)).toEqual({ entry: "src/index.js", mode: "source-js" });
  });

  it("requires dist for TypeScript projects", async () => {
    await writeFile(join(dir, "tsconfig.json"), "{}");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "index.ts"), "export {};");
    expect(() => resolveStartPlan(dir)).toThrow(/qqbot build/);
  });

  it("prefers built dist entry over source", async () => {
    await mkdir(join(dir, "dist"), { recursive: true });
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "dist", "index.js"), "export {};");
    await writeFile(join(dir, "src", "index.js"), "export {};");
    expect(resolveStartPlan(dir)).toEqual({ entry: "dist/index.js", mode: "dist" });
  });

  it("supports dist/src/index.js layout", async () => {
    await mkdir(join(dir, "dist", "src"), { recursive: true });
    await writeFile(join(dir, "dist", "src", "index.js"), "export {};");
    expect(resolveStartPlan(dir)).toEqual({ entry: "dist/src/index.js", mode: "dist" });
  });

  it("compiles a TypeScript template with tsc -p and finds dist for start", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2023",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          rootDir: "src",
          outDir: "dist",
          strict: true,
          skipLibCheck: true,
        },
        include: ["src/**/*.ts"],
      }),
    );
    await writeFile(join(dir, "src", "index.ts"), 'console.log("build-ok");\n');
    execFileSync(process.execPath, [tscBin, "-p", "tsconfig.json"], { cwd: dir, stdio: "pipe" });
    expect(resolveStartPlan(dir)).toEqual({ entry: "dist/index.js", mode: "dist" });
    const output = execFileSync(process.execPath, ["dist/index.js"], { cwd: dir, encoding: "utf8" });
    expect(output.trim()).toBe("build-ok");
  }, 30_000);
});
