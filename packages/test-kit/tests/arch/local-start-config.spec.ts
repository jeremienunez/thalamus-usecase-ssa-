import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "../../../..");
const ENV_EXAMPLE = readFileSync(resolve(REPO_ROOT, ".env.example"), "utf8");

function workspaceDirs(): string[] {
  return ["apps", "packages"].flatMap((group) =>
    readdirSync(resolve(REPO_ROOT, group), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => resolve(REPO_ROOT, group, entry.name)),
  );
}

function sourceText(): string {
  return workspaceDirs()
    .map((dir) => resolve(dir, "src"))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec)\./.test(file))
        .map((file) => readFileSync(resolve(dir, file), "utf8")),
    )
    .join("\n");
}

/** Env files loaded by the workspace scripts, relative to the repo root. */
function loadedEnvFiles(): string[] {
  const files = workspaceDirs().flatMap((dir) => {
    const manifest = readFileSync(resolve(dir, "package.json"), "utf8");
    return [...manifest.matchAll(/--env-file=(\S+)/g)].map((match) =>
      relative(REPO_ROOT, resolve(dir, match[1]!)),
    );
  });
  return [...new Set(files)];
}

describe("Local start configuration", () => {
  it("documents in .env.example only variables that the code reads", () => {
    const source = sourceText();
    const documented = [...ENV_EXAMPLE.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(
      (match) => match[1]!,
    );

    const unread = documented.filter(
      (name) => !new RegExp(`\\b${name}\\b`).test(source),
    );

    expect(documented).toContain("DATABASE_URL");
    expect(unread).toEqual([]);
  });

  it("asks the reader to create the env file that the start scripts load", () => {
    const target = /Copy to (\S+)/.exec(ENV_EXAMPLE)?.[1];

    expect(loadedEnvFiles()).toEqual([target]);
  });
});
