#!/usr/bin/env node
// Build a dataset repository (dataset.json and predicates/) into an export for
// the browser and a manifest describing it, or check a built one.
//
//   node scripts/dataset.mjs build [REPOSITORY] [--out DIR]   default: . and REPOSITORY/dist/dataset
//   node scripts/dataset.mjs check [DIR]                      default: dist/dataset
//
// Building needs the BeingDB release that the installed beingdb-wasm was built
// from: `beingdb` on PATH, or BEINGDB=/path/to/beingdb.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createBeingDB, version as runtime } from "beingdb-wasm";

const MANIFEST = "manifest.json";
const text = (value) => typeof value === "string" && value.trim() !== "";
const DATASET_FIELDS = {
  id: [(v) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v), "lower-case letters, digits and hyphens"],
  version: [(v) => /^\d+\.\d+\.\d+$/.test(v), "a version such as 1.0.0"],
  title: [text, "text"],
  license: [text, "text"],
  attribution: [text, "text"],
  repository: [(v) => /^https:\/\/[^\s@]+$/.test(v), "an https:// address"],
};

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(e.code === "ENOENT" ? `${file} not found` : `${file}: ${e.message}`);
  }
}

function checkFields(file, object) {
  for (const [field, [valid, expected]] of Object.entries(DATASET_FIELDS))
    if (typeof object?.[field] !== "string" || !valid(object[field])) throw new Error(`${file}: "${field}" must be ${expected}`);
}

function run(cmd, args, options) {
  const result = spawnSync(cmd, args, { encoding: "utf8", ...options });
  if (result.error) throw new Error(`could not run ${cmd}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${path.basename(cmd)} ${args[0]} failed:\n${result.stderr}${result.stdout}`);
  return result;
}

function source(repository, root) {
  const git = (...args) => run("git", ["-C", root, ...args]).stdout.trim();
  return {
    repository,
    commit: git("rev-parse", "HEAD"),
    dirty: git("status", "--porcelain", "--", "predicates", "dataset.json") !== "",
  };
}

async function summarize(text) {
  const { predicates, facts, environmentFingerprint, languageVersion } = await (await createBeingDB()).load(text);
  return { environmentFingerprint, languageVersion, predicates, facts };
}

export async function build(root, out = path.join(root, "dist", "dataset"), beingdb = process.env.BEINGDB || "beingdb") {
  const datasetFile = path.join(root, "dataset.json");
  const dataset = readJson(datasetFile);
  checkFields(datasetFile, dataset);
  const { id, version, title, license, attribution, repository } = dataset;

  // Fact IDs, and so the checksum, can differ between BeingDB versions.
  const found = run(beingdb, ["--version"]).stdout.trim();
  if (found !== runtime.beingdb)
    throw new Error(`BeingDB ${runtime.beingdb} is needed, to match beingdb-wasm ${runtime.beingdbWasm}, but ${beingdb} is ${found}. Set BEINGDB=/path/to/beingdb`);

  const work = mkdtempSync(path.join(tmpdir(), "beingdb-dataset-"));
  try {
    const [git, pack, built] = ["git_store", "pack_store", "built"].map((name) => path.join(work, name));
    const file = `${id}.browser.json`;
    mkdirSync(built);
    run(beingdb, ["import", "--input", root, "--git", git]);
    // `beingdb compile` succeeds even when it skips facts it cannot read.
    const skipped = run(beingdb, ["compile", "--git", git, "--pack", pack]).stderr.match(/^\s*Skipping invalid fact: .*$/gm);
    if (skipped) throw new Error(`predicates/ has facts BeingDB cannot read:\n${skipped.join("\n")}`);
    run(beingdb, ["export", "--pack", pack, "-o", path.join(built, file)]);

    const bytes = readFileSync(path.join(built, file));
    const manifest = {
      manifestVersion: 1,
      id,
      version,
      title,
      license,
      attribution,
      export: {
        file,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
        format: runtime.exportFormat,
        formatVersion: runtime.exportFormatVersion,
      },
      schema: await summarize(bytes.toString("utf8")),
      source: source(repository, root),
      beingdb: { version: found },
    };
    writeFileSync(path.join(built, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    await check(built);

    mkdirSync(out, { recursive: true });
    for (const name of readdirSync(built)) copyFileSync(path.join(built, name), path.join(out, name));
    return manifest;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Throws if the dataset in `dir` is damaged, or cannot be used with the installed beingdb-wasm. */
export async function check(dir) {
  const file = path.join(dir, MANIFEST);
  const manifest = readJson(file);
  if (manifest?.manifestVersion !== 1) throw new Error(`${file}: manifestVersion ${manifest?.manifestVersion} is not supported (expected 1)`);
  checkFields(file, { ...manifest, repository: manifest.source?.repository });

  const { export: exported, schema } = manifest;
  if (!text(exported?.file) || path.basename(exported.file) !== exported.file) throw new Error(`${file}: "export.file" must be a file name`);
  const compatible = [
    ["export format", exported.format, runtime.exportFormat],
    ["export format version", exported.formatVersion, runtime.exportFormatVersion],
    ["query language", schema?.languageVersion, runtime.language],
  ];
  for (const [what, actual, expected] of compatible)
    if (actual !== expected) throw new Error(`${file}: ${what} ${actual} cannot be used with beingdb-wasm ${runtime.beingdbWasm}, which needs ${expected}`);

  const data = path.join(dir, exported.file);
  const bytes = readFileSync(data);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== exported.sha256) throw new Error(`${data} does not match its manifest: its sha256 is ${sha256}, expected ${exported.sha256}`);

  const loaded = await summarize(bytes.toString("utf8"));
  for (const [field, value] of Object.entries(loaded))
    if (value !== schema[field]) throw new Error(`${file}: schema.${field} is ${schema[field]}, but the export has ${value}`);

  const warnings = [];
  if (manifest.beingdb?.version !== runtime.beingdb)
    warnings.push(`built with BeingDB ${manifest.beingdb?.version}; beingdb-wasm ${runtime.beingdbWasm} contains ${runtime.beingdb}`);
  if (manifest.source.dirty) warnings.push("built from uncommitted changes, so it cannot be rebuilt from its commit");
  return { manifest, warnings };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
  const [command, dir, ...extra] = positionals;
  if (!["build", "check"].includes(command) || extra.length || (command === "check" && values.out))
    throw new Error("usage: dataset.mjs build [REPOSITORY] [--out DIR] | check [DIR]");
  let target = path.resolve(dir ?? (command === "build" ? "." : "dist/dataset"));
  if (command === "build") {
    const root = target;
    target = path.resolve(values.out ?? path.join(root, "dist", "dataset"));
    await build(root, target);
  }
  const { manifest, warnings } = await check(target);
  console.log(`${manifest.id} ${manifest.version}: ${manifest.schema.predicates} predicates, ${manifest.schema.facts} facts`);
  console.log(`  ${path.join(target, manifest.export.file)}\n  sha256 ${manifest.export.sha256}`);
  for (const warning of warnings) console.warn(`  warning: ${warning}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch((e) => {
    console.error(`dataset: ${e.message}`);
    process.exitCode = 1;
  });
