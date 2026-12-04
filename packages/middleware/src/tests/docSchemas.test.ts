import assert from "node:assert/strict";
import { test } from "node:test";

import { generateDocSchemas } from "../../scripts/generateDocSchemas";

import { docSchemas } from "@/routes/docSchemas.gen";

// The committed component schemas must match what the generator produces from the current types and
// route docs. On failure, run `pnpm --filter=@eesimple/middleware docs:schemas` and commit the result.
test("docSchemas.gen.ts is up to date with @eesimple/types and the route docs", () => {
  assert.deepEqual(docSchemas, generateDocSchemas());
});
