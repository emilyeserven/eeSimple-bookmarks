/**
 * Generate the OpenAPI component schemas behind the documented responses in `/docs`.
 *
 * Route docs reference wire types by name (`typeRef("Bookmark")`, `listOf`, `crudDocs` in
 * `src/routes/docResponses.ts`).
 * This script reads those names from the route files, then walks the matching exported types in
 * `@eesimple/types` with the TypeScript compiler and writes them, and every named type they reach, as
 * OpenAPI 3.0 schemas. Property descriptions come from the types' own JSDoc, so the API docs and the
 * type comments can't drift apart.
 *
 * Run: `pnpm --filter=@eesimple/middleware docs:schemas`. `src/tests/docSchemas.test.ts` fails when
 * the committed file is stale.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

type Schema = Record<string, unknown>;

const here = dirname(fileURLToPath(import.meta.url));
const middlewareRoot = resolve(here, "..");
const typesEntry = resolve(middlewareRoot, "../types/src/index.ts");
const routesDir = join(middlewareRoot, "src/routes");
export const GENERATED_FILE = join(routesDir, "docSchemas.gen.ts");

/** Every `typeRef("Name")` / `listOf("Name", …)` / `crudDocs("Name", …)` in a route file: the generated set's roots. */
export function referencedTypeNames(dir = routesDir): string[] {
  const names = new Set<string>();
  const walk = (path: string) => {
    for (const entry of readdirSync(path, {
      withFileTypes: true,
    })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".gen.ts")) {
        const text = readFileSync(full, "utf8");
        for (const match of text.matchAll(/\b(?:typeRef|listOf|crudDocs)\(\s*"([A-Za-z0-9_]+)"/g)) names.add(match[1]);
        for (const match of text.matchAll(/\bdescribeFrom\(\s*[\w.]+,\s*"([A-Za-z0-9_]+)"/g)) names.add(match[1]);
      }
    }
  };
  walk(dir);
  return [...names].sort();
}

function docOf(symbol: ts.Symbol | undefined, checker: ts.TypeChecker): string | undefined {
  if (!symbol) return undefined;
  const text = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
  return text ? text.replace(/\{@link\s+([^}|]+?)(?:\s*\|[^}]*)?\}/g, "`$1`") : undefined;
}

/** Generate schemas for `roots` and everything they reference, keyed by type name. */
export function generateDocSchemas(roots: string[] = referencedTypeNames()): Record<string, Schema> {
  const program = ts.createProgram([typesEntry], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  const entry = program.getSourceFile(typesEntry);
  if (!entry) throw new Error(`Cannot load ${typesEntry}`);
  const moduleSymbol = checker.getSymbolAtLocation(entry);
  if (!moduleSymbol) throw new Error("The types entry has no module symbol");

  /** Exported interfaces and type aliases, by name. */
  const exported = new Map<string, ts.Symbol>();
  for (const sym of checker.getExportsOfModule(moduleSymbol)) {
    const target = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
    if (target.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) exported.set(sym.name, target);
  }

  const out: Record<string, Schema> = {};
  const queue = [...roots];

  /** The exported name a type is declared under, when it is one of ours. */
  function exportedName(type: ts.Type): string | undefined {
    const symbol = type.aliasSymbol ?? type.getSymbol();
    if (!symbol || type.aliasTypeArguments?.length) return undefined;
    const target = exported.get(symbol.name);
    return target && (target === symbol || target === type.aliasSymbol) ? symbol.name : undefined;
  }

  function ref(name: string): Schema {
    if (!(name in out) && !queue.includes(name)) queue.push(name);
    return {
      $ref: `#/components/schemas/${name}`,
    };
  }

  function convert(type: ts.Type, depth: number, allowRef = true): Schema {
    if (depth > 12) return {};
    const named = allowRef ? exportedName(type) : undefined;
    if (named) return ref(named);

    const flags = type.flags;
    if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};
    if (flags & ts.TypeFlags.String) return {
      type: "string",
    };
    if (flags & ts.TypeFlags.Number) return {
      type: "number",
    };
    if (flags & ts.TypeFlags.Boolean) return {
      type: "boolean",
    };
    if (flags & ts.TypeFlags.StringLiteral) {
      return {
        type: "string",
        enum: [(type as ts.StringLiteralType).value],
      };
    }
    if (flags & ts.TypeFlags.NumberLiteral) {
      return {
        type: "number",
        enum: [(type as ts.NumberLiteralType).value],
      };
    }
    if (flags & ts.TypeFlags.BooleanLiteral) return {
      type: "boolean",
    };
    if (flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return {
      nullable: true,
    };

    if (type.isUnion()) {
      const members = type.types.filter(t => !(t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)));
      const nullable = members.length !== type.types.length
        && type.types.some(t => t.flags & ts.TypeFlags.Null);
      let schema: Schema;
      if (members.length > 0 && members.every(t => t.flags & ts.TypeFlags.StringLiteral)) {
        schema = {
          type: "string",
          enum: members.map(t => (t as ts.StringLiteralType).value),
        };
      }
      else if (members.length > 0 && members.every(t => t.flags & ts.TypeFlags.NumberLiteral)) {
        schema = {
          type: "number",
          enum: members.map(t => (t as ts.NumberLiteralType).value),
        };
      }
      else if (members.length > 0 && members.every(t => t.flags & ts.TypeFlags.BooleanLiteral)) {
        schema = {
          type: "boolean",
        };
      }
      else if (members.length === 1) {
        schema = convert(members[0], depth + 1);
      }
      else {
        schema = {
          oneOf: members.map(t => convert(t, depth + 1)),
        };
      }
      if (!nullable) return schema;
      // A `$ref` can't carry siblings in OpenAPI 3.0, so a nullable reference wraps it.
      return "$ref" in schema
        ? {
          allOf: [schema],
          nullable: true,
        }
        : {
          ...schema,
          nullable: true,
        };
    }

    if (checker.isArrayType(type)) {
      const [item] = checker.getTypeArguments(type as ts.TypeReference);
      return {
        type: "array",
        items: item ? convert(item, depth + 1) : {},
      };
    }
    if (checker.isTupleType(type)) {
      const items = checker.getTypeArguments(type as ts.TypeReference);
      return {
        type: "array",
        minItems: items.length,
        maxItems: items.length,
        items: items.length === 1
          ? convert(items[0], depth + 1)
          : {
            oneOf: items.map(t => convert(t, depth + 1)),
          },
      };
    }

    if (flags & ts.TypeFlags.Object || type.isIntersection()) {
      const symbol = type.getSymbol();
      if (symbol?.name === "Date") return {
        type: "string",
        format: "date-time",
      };
      if (type.getCallSignatures().length > 0) return {};
      const schema: Schema = {
        type: "object",
      };
      const properties: Record<string, Schema> = {};
      const required: string[] = [];
      for (const prop of checker.getPropertiesOfType(type)) {
        const declaration = prop.valueDeclaration ?? prop.declarations?.[0];
        const propType = declaration
          ? checker.getTypeOfSymbolAtLocation(prop, declaration)
          : checker.getTypeOfSymbol(prop);
        if (propType.getCallSignatures().length > 0) continue;
        let propSchema = convert(propType, depth + 1);
        const description = docOf(prop, checker);
        if (description) {
          propSchema = "$ref" in propSchema
            ? {
              allOf: [propSchema],
              description,
            }
            : {
              ...propSchema,
              description,
            };
        }
        properties[prop.name] = propSchema;
        if (!(prop.flags & ts.SymbolFlags.Optional)) required.push(prop.name);
      }
      if (Object.keys(properties).length > 0) schema.properties = properties;
      if (required.length > 0) schema.required = required;
      const index = checker.getIndexInfoOfType(type, ts.IndexKind.String);
      if (index) schema.additionalProperties = convert(index.type, depth + 1);
      return schema;
    }

    return {};
  }

  for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
    if (name in out) continue;
    const symbol = exported.get(name);
    if (!symbol) throw new Error(`typeRef("${name}"): no exported interface or type alias of that name in @eesimple/types`);
    out[name] = {};
    const type = checker.getDeclaredTypeOfSymbol(symbol);
    const schema = convert(type, 0, false);
    const description = docOf(symbol, checker);
    out[name] = description
      ? {
        ...schema,
        description,
      }
      : schema;
  }

  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** The generated module's source. */
export function renderDocSchemas(schemas: Record<string, Schema>): string {
  return `/* eslint-disable */
// GENERATED by scripts/generateDocSchemas.ts — do not edit. Regenerate with
// \`pnpm --filter=@eesimple/middleware docs:schemas\`.

/** OpenAPI component schemas for the wire types the route docs reference (see \`routes/docResponses.ts\`). */
export const docSchemas: Record<string, Record<string, unknown>> = ${JSON.stringify(schemas, null, 2)};
`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(GENERATED_FILE, renderDocSchemas(generateDocSchemas()));
  process.stdout.write(`Wrote ${GENERATED_FILE}\n`);
}
