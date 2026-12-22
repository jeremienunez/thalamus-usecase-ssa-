import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "../../../..");

type WorkspaceManifest = {
  name: string;
  dependencies?: Record<string, string>;
};

type CopyInstruction = { stage: string; sources: string[]; target: string };

function readManifest(dir: string): WorkspaceManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, dir, "package.json"), "utf8"),
  );
}

/** Workspace package name -> directory, for everything under `packages/`. */
function workspacePackageDirs(): Map<string, string> {
  const dirs = readdirSync(resolve(REPO_ROOT, "packages"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}`);
  return new Map(dirs.map((dir) => [readManifest(dir).name, dir]));
}

/** Directories of every workspace package the app needs at runtime. */
function runtimeWorkspaceDirs(appDir: string): string[] {
  const packageDirs = workspacePackageDirs();
  const seen = new Set<string>();
  const queue = [appDir];
  while (queue.length > 0) {
    const { dependencies = {} } = readManifest(queue.shift()!);
    for (const name of Object.keys(dependencies)) {
      const dir = packageDirs.get(name);
      if (!dir || seen.has(dir)) continue;
      seen.add(dir);
      queue.push(dir);
    }
  }
  return [...seen].sort();
}

function parseCopies(dockerfile: string): CopyInstruction[] {
  const copies: CopyInstruction[] = [];
  let stage = "";
  for (const line of dockerfile.split("\n")) {
    const from = /^FROM\s+\S+\s+AS\s+(\S+)/i.exec(line);
    if (from) stage = from[1]!;
    const copy = /^COPY\s+(.+)$/.exec(line);
    if (!copy) continue;
    const args = copy[1]!.trim().split(/\s+/).filter((a) => !a.startsWith("--"));
    copies.push({
      stage,
      sources: args.slice(0, -1),
      target: args.at(-1)!.replace(/\/$/, ""),
    });
  }
  return copies;
}

function missingCopies(appDir: string, dockerfilePath: string): string[] {
  const copies = parseCopies(
    readFileSync(resolve(REPO_ROOT, dockerfilePath), "utf8"),
  );
  const isCopied = (stage: string, source: string, target: string): boolean =>
    copies.some(
      (copy) =>
        copy.stage === stage &&
        copy.target === target &&
        copy.sources.includes(source),
    );
  return runtimeWorkspaceDirs(appDir).flatMap((dir) => [
    ...(isCopied("deps", `${dir}/package.json`, dir)
      ? []
      : [`deps: ${dir}/package.json`]),
    ...(isCopied("build", dir, dir) ? [] : [`build: ${dir}`]),
  ]);
}

describe("Docker images copy their workspace dependencies", () => {
  it("resolves transitive workspace dependencies of the console-api", () => {
    expect(runtimeWorkspaceDirs("apps/console-api")).toEqual([
      "packages/db-schema",
      "packages/shared",
      "packages/sweep",
      "packages/temporal",
      "packages/thalamus",
    ]);
  });

  it("copies the manifest and the source of every console-api workspace dependency", () => {
    expect(
      missingCopies("apps/console-api", "infra/docker/console-api.Dockerfile"),
    ).toEqual([]);
  });

  it("copies the manifest and the source of every console workspace dependency", () => {
    expect(
      missingCopies("apps/console", "infra/docker/console.Dockerfile"),
    ).toEqual([]);
  });
});
