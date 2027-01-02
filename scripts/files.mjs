// Keeps the repository free of files that no longer belong to the project.
//
// A "changed files" zip adds and replaces files but cannot delete one, so a file
// removed in a later version stays behind and can break the build. This compares
// the files Git tracks with docs/FILE_MANIFEST.txt, the list of files the project
// should have.
//
//   npm run files:check     lists tracked files that are not in the manifest
//   npm run files:update    rewrites the manifest from the files on disk
//
// Run files:update after adding or removing files on purpose, and commit it.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";

const MANIFEST = "docs/FILE_MANIFEST.txt";
const ROOTS = ["src", "supabase", "tests", "docs", "scripts"];
const TOP = [
  ".env.example", ".gitignore", ".nvmrc", "README.md", "eslint.config.mjs", "next.config.ts",
  "package.json", "package-lock.json", "postcss.config.mjs", "apphosting.yaml", "firebase.json", "firestore.rules", "firestore.indexes.json", "storage.rules", "tsconfig.json",
  "vitest.config.ts", "vitest.emulator.config.ts",
];

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
// Without Git (a downloaded copy), the files on disk are the list.
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".next" || name === ".git") return [];
    const path = `${dir}/${name}`;
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
function listFiles() {
  try {
    return git("ls-files", "--cached", "--others", "--exclude-standard");
  } catch {
    return [...TOP.filter(existsSync), ...ROOTS.filter(existsSync).flatMap(walk)];
  }
}

const inScope = (file) => TOP.includes(file) || ROOTS.some((root) => file.startsWith(`${root}/`));

if (process.argv[2] === "update") {
  const files = listFiles()
    .filter(inScope)
    .filter((file) => file !== MANIFEST && existsSync(file))
    .sort();
  writeFileSync(MANIFEST, `${files.join("\n")}\n`);
  console.log(`Wrote ${files.length} files to ${MANIFEST}`);
} else {
  if (!existsSync(MANIFEST)) {
    console.error(`${MANIFEST} is missing. Run: npm run files:update`);
    process.exit(2);
  }
  const wanted = new Set(readFileSync(MANIFEST, "utf8").split("\n").filter(Boolean));
  const stale = git("ls-files").filter(inScope).filter((file) => file !== MANIFEST && !wanted.has(file));
  const missing = [...wanted].filter((file) => !existsSync(file));
  for (const file of stale) console.log(`stale   ${file}   (git rm ${file})`);
  for (const file of missing) console.log(`missing ${file}`);
  if (stale.length + missing.length === 0) console.log("No stale or missing files.");
  process.exit(stale.length + missing.length === 0 ? 0 : 1);
}
