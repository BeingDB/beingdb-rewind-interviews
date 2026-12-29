import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { createBeingDB, version as runtime } from "beingdb-wasm";
import { build, check } from "../../scripts/dataset.mjs";

const beingdb = process.env.BEINGDB || "beingdb";
const found = spawnSync(beingdb, ["--version"], { encoding: "utf8" }).stdout?.trim();
const skip = found === runtime.beingdb ? false : `needs BeingDB ${runtime.beingdb} (found ${found ?? "none"}); set BEINGDB=/path/to/beingdb`;

const DATASET = {
  id: "test-boats",
  version: "1.2.3",
  title: "Boats",
  license: "CC0-1.0",
  attribution: "Invented for this test",
  repository: "https://example.org/boats",
};

describe("dataset build and check", { skip }, () => {
  let work, repo, built;
  const git = (...args) => {
    const identity = ["-c", "user.name=test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false"];
    assert.equal(spawnSync("git", ["-C", repo, ...identity, ...args]).status, 0, `git ${args[0]}`);
  };
  const writeDataset = (changes) => writeFileSync(path.join(repo, "dataset.json"), JSON.stringify({ ...DATASET, ...changes }));

  before(async () => {
    work = mkdtempSync(path.join(tmpdir(), "dataset-test-"));
    repo = path.join(work, "repo");
    built = path.join(work, "built");
    mkdirSync(path.join(repo, "predicates"), { recursive: true });
    writeFileSync(path.join(repo, "predicates", "built_in.pl"), "built_in(sea_otter, @1974).\nbuilt_in(grey_heron, @1981).\n");
    writeFileSync(path.join(repo, "predicates", "owner.pl"), 'owner(sea_otter, "Ada Quill").\n');
    writeDataset();
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "facts");
    await build(repo, built);
  });
  after(() => rmSync(work, { recursive: true, force: true }));

  // A copy of the built dataset with its manifest changed by `edit`.
  function altered(edit) {
    const dir = mkdtempSync(path.join(work, "altered-"));
    cpSync(built, dir, { recursive: true });
    const file = path.join(dir, "manifest.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    edit(manifest, dir);
    writeFileSync(file, JSON.stringify(manifest));
    return dir;
  }

  test("the export can be queried, and the manifest describes it", async () => {
    const { manifest, warnings } = await check(built);
    assert.deepEqual(warnings, []);
    assert.equal(manifest.id, "test-boats");
    assert.equal(manifest.license, "CC0-1.0");
    assert.equal(manifest.schema.predicates, 2);
    assert.equal(manifest.schema.facts, 3);
    assert.match(manifest.source.commit, /^[0-9a-f]{40}$/);
    assert.deepEqual(readdirSync(built).sort(), ["manifest.json", "test-boats.browser.json"]);

    const db = await createBeingDB();
    await db.load(readFileSync(path.join(built, manifest.export.file), "utf8"));
    const { response } = await db.query("find Boat, Owner\nwhere\n  built_in(Boat, Y)\n  owner(Boat, Owner)\n  Y < 1980");
    assert.deepEqual(response.results.map((row) => row.Owner.value), ["Ada Quill"]);
  });

  test("building one commit twice gives identical files", async () => {
    const again = path.join(work, "again");
    await build(repo, again);
    for (const name of readdirSync(built)) assert.deepEqual(readFileSync(path.join(again, name)), readFileSync(path.join(built, name)), name);
  });

  test("a changed export is refused", async () => {
    const dir = altered(() => {});
    const file = path.join(dir, "test-boats.browser.json");
    writeFileSync(file, readFileSync(file, "utf8").replaceAll("1974", "1975"));
    await assert.rejects(check(dir), /does not match its manifest: its sha256 is/);
  });

  test("an incompatible or malformed manifest is refused", async () => {
    const cases = [
      [(m) => (m.export.sha256 = "0".repeat(64)), /expected 0{64}/],
      [(m) => (m.export.format = "other"), /export format other cannot be used/],
      [(m) => (m.export.formatVersion = 99), /export format version 99 cannot be used/],
      [(m) => (m.schema.languageVersion = "beingdb-dsl/9"), /query language beingdb-dsl\/9 cannot be used/],
      [(m) => (m.schema.facts = 4), /schema\.facts is 4, but the export has 3/],
      [(m) => (m.manifestVersion = 2), /manifestVersion 2 is not supported/],
      [(m) => (m.export.file = "../repo/dataset.json"), /must be a file name/],
      [(m) => delete m.license, /"license" must be text/],
      [(m) => delete m.schema, /query language undefined/],
    ];
    for (const [edit, message] of cases) await assert.rejects(check(altered(edit)), message);
    await assert.rejects(check(work), /manifest\.json not found/);
  });

  test("another BeingDB version is a warning", async () => {
    const { warnings } = await check(altered((m) => (m.beingdb.version = "0.5.8")));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /built with BeingDB 0\.5\.8/);
  });

  test("a failed build writes nothing", async () => {
    const out = path.join(work, "failed");
    writeDataset({ id: "Test Boats" });
    await assert.rejects(build(repo, out), /"id" must be lower-case/);
    writeDataset();
    const bad = path.join(repo, "predicates", "bad.pl");
    writeFileSync(bad, "bad(one, two).\nbad(one\n");
    await assert.rejects(build(repo, out), /cannot read:\n\s*Skipping invalid fact: bad\(one /);
    writeFileSync(bad, "bad(one, two).\nbad(one).\n");
    await assert.rejects(build(repo, out), /Mixed arities in bad/);
    rmSync(bad);
    await assert.rejects(build(repo, out, process.execPath), new RegExp(`BeingDB ${runtime.beingdb} is needed`));
    assert.equal(existsSync(out), false);
  });

  test("uncommitted facts are recorded", async () => {
    writeFileSync(path.join(repo, "predicates", "crew.pl"), "crew(sea_otter, 4).\n");
    const out = path.join(work, "dirty");
    assert.equal((await build(repo, out)).source.dirty, true);
    assert.match((await check(out)).warnings[0], /uncommitted changes/);
  });
});
