// Runs supabase/migrations and the pgTAP tests in supabase/tests/database on
// PGlite (Postgres in WebAssembly), so database tests need no Docker.
//
//   pnpm test:db
//
// supabase/tests/base-schema.stub.sql stands in for the Supabase platform and
// for the base tables that are not committed yet (audit item S3). With a full
// local stack, `supabase test db` runs the same tests against real Supabase.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgtap } from "@electric-sql/pglite-pgtap";
import { vector } from "@electric-sql/pglite-pgvector";

const root = new URL("..", import.meta.url).pathname;
const migrationsDir = join(root, "supabase/migrations");
const testsDir = join(root, "supabase/tests/database");
const sqlFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

let failed = false;

for (const testFile of sqlFiles(testsDir)) {
  // A fresh database per test file, so files cannot affect each other.
  const db = await PGlite.create({ extensions: { vector, pgtap } });

  const apply = async (label, sql) => {
    try {
      await db.exec(sql);
    } catch (error) {
      console.error(`✗ ${label}: ${error.message}`);
      process.exit(1);
    }
  };

  await apply("base-schema.stub.sql", readFileSync(join(root, "supabase/tests/base-schema.stub.sql"), "utf8"));
  for (const migration of sqlFiles(migrationsDir)) {
    await apply(migration, readFileSync(join(migrationsDir, migration), "utf8"));
  }

  // PGlite installs extensions into the current schema only.
  const sql = readFileSync(join(testsDir, testFile), "utf8").replace(
    /create extension if not exists pgtap with schema extensions;/,
    "create extension if not exists pgtap;",
  );

  let output;
  try {
    const results = await db.exec(sql);
    output = results
      .flatMap((r) => r.rows.map((row) => Object.values(row).join(" ")))
      // Keep TAP output; drop rows from fixture statements.
      .filter((line) => /^(ok|not ok|1\.\.|#)/.test(line))
      .join("\n");
  } catch (error) {
    console.error(`✗ ${testFile}: ${error.message}`);
    failed = true;
    continue;
  }

  console.log(`# ${testFile}\n${output}`);
  if (/^not ok|Looks like you/m.test(output) || !/^ok /m.test(output)) failed = true;
  await db.close();
}

process.exit(failed ? 1 : 0);
