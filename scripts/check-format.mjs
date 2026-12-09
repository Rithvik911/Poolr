import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { check, resolveConfig } from "prettier";

const requestedBase = process.argv[2];
const baseRef =
  requestedBase && !/^0+$/.test(requestedBase) ? requestedBase : "HEAD";
const base = execFileSync(
  "git",
  ["rev-parse", "--verify", "--end-of-options", `${baseRef}^{commit}`],
  { encoding: "utf8" },
).trim();
const changes = execFileSync(
  "git",
  ["diff", "--name-only", "-z", "--diff-filter=ACMR", base, "--"],
  { encoding: "utf8" },
);
const untracked = execFileSync(
  "git",
  ["ls-files", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
);
const candidates = [...new Set((changes + untracked).split("\0"))].filter(
  (file) =>
    /\.(?:[cm]?[jt]sx?|json|ya?ml)$/.test(file) &&
    !file.endsWith("/package-lock.json") &&
    file !== "package-lock.json",
);

const results = await Promise.all(
  candidates.map(async (file) => {
    const config = await resolveConfig(file);
    const content = await readFile(file, "utf8");
    return (await check(content, { ...config, filepath: file })) ? null : file;
  }),
);
const unformatted = results.filter(Boolean);

if (unformatted.length) {
  console.error("Prettier found formatting changes in:");
  for (const file of unformatted) console.error(file);
  console.error('Use npm run format -- "<path>" to format the listed files.');
  process.exitCode = 1;
} else {
  console.log(`Prettier checked ${candidates.length} changed file(s).`);
}
