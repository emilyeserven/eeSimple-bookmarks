import type { SwaggerTransform } from "@fastify/swagger";
import type { FastifySchema } from "fastify";

import { docSchemas } from "@/routes/docSchemas.gen";

/**
 * Documentation-only response schemas for the OpenAPI spec served at `/docs`.
 *
 * External LLM agents read that spec, so the routes they call document their success and error
 * responses field by field. Putting those schemas on a route's `schema.response` would also make
 * Fastify *serialize* with them (fast-json-stringify drops undeclared fields and coerces types), which
 * would change what the API sends. Instead a route lists them under `config.docResponses`, and
 * {@link docResponsesTransform} (the `@fastify/swagger` `transform` hook) copies them into the spec
 * only. The handlers' output is untouched. The route needs a `schema` (even just a `summary`) for
 * `@fastify/swagger` to apply the transform.
 *
 * The schemas are OpenAPI 3.0 (`nullable: true`, not type arrays) because nothing validates them.
 */

export type Schema = Record<string, unknown>;

/** A route's documented responses, keyed by status code. */
export type DocResponses = Record<number, Schema>;

/** Route `config` carrying documentation-only responses. */
export interface DocResponsesConfig {
  docResponses: DocResponses;
}

/** `@fastify/swagger` transform: surface `config.docResponses` as the route's documented responses. */
export const docResponsesTransform: SwaggerTransform<FastifySchema> = ({
  schema, url, route,
}) => {
  const docResponses = (route?.config as Partial<DocResponsesConfig> | undefined)?.docResponses;
  if (!docResponses || !schema || schema.response) return {
    schema,
    url,
  };
  return {
    schema: {
      ...schema,
      response: docResponses,
    },
    url,
  };
};

export const str = (description: string): Schema => ({
  type: "string",
  description,
});

export const nullableStr = (description: string): Schema => ({
  type: "string",
  nullable: true,
  description,
});

export const num = (description: string): Schema => ({
  type: "number",
  description,
});

export const bool = (description: string): Schema => ({
  type: "boolean",
  description,
});

export const arr = (description: string, items: Schema): Schema => ({
  type: "array",
  description,
  items,
});

export const obj = (description: string, properties: Record<string, Schema>): Schema => ({
  type: "object",
  description,
  properties,
});

/** The uniform `AppError` envelope (`utils/errors.ts` `errorBody`). */
export function errorResponse(description: string): Schema {
  return obj(description, {
    message: str("What went wrong, in English. Specific enough to fix the request from."),
    code: str("Stable machine-readable code, e.g. `notFound`, `validation`, `schemaValidation`."),
    statusCode: num("The HTTP status."),
    params: obj("Values interpolated into the message, when any (e.g. the ambiguous `sectionId`).", {}),
  });
}

/* ── Named wire types and standard responses ──────────────────────────────────────────────────── */

/**
 * A reference to a wire type from `@eesimple/types`, documented field by field from its own JSDoc.
 * `scripts/generateDocSchemas.ts` finds every literal `typeRef` name in the route files and generates the
 * component schema into `docSchemas.gen.ts`, so the name must be an exported interface or type alias.
 */
export function typeRef(name: string, description?: string): Schema {
  const ref = {
    $ref: `#/components/schemas/${name}`,
  };
  return description
    ? {
      description,
      allOf: [ref],
    }
    : ref;
}

/** An array of a named wire type. */
export function listOf(name: string, description: string): Schema {
  return arr(description, typeRef(name));
}

/** The 400 every validated input can return (Fastify schema validation, code `schemaValidation`). */
export const validationError = errorResponse(
  "The request failed schema validation (wrong type, missing required field, bad format). The message names the field.",
);

/** The 400 for a malformed `:id` path parameter. */
export const invalidId = errorResponse("The id is not a UUID (code `schemaValidation`).");

/** A 404 `NotFoundError` for an entity, e.g. `notFound("Category")` → "Category not found". */
export function notFound(entity: string): Schema {
  return errorResponse(`\`${entity} not found\` (code \`notFound\`).`);
}

/** A 204 with no body. */
export function noContent(description = "Done. No body."): Schema {
  return {
    description,
    type: "null",
  };
}

/** The per-item result of a bulk delete. */
export const bulkDeleteResults = listOf(
  "BulkDeleteResult",
  "One result per requested id, in request order. Always 200: check each `status`.",
);

/**
 * Documented responses for an entity's standard routes: list, get, create (201), update and delete
 * (204). `entity` names both the wire type (`typeRef`) and the 404 message.
 */
export function crudDocs(typeName: string, entity: string) {
  const one = typeRef(typeName);
  const missing = notFound(entity);
  return {
    list: {
      docResponses: {
        200: listOf(typeName, `Every ${entity.toLowerCase()}.`),
      },
    },
    get: {
      docResponses: {
        200: one,
        400: invalidId,
        404: missing,
      },
    },
    create: {
      docResponses: {
        201: typeRef(typeName, `Created. The new ${entity.toLowerCase()}.`),
        400: validationError,
      },
    },
    update: {
      docResponses: {
        200: typeRef(typeName, `Updated. The whole ${entity.toLowerCase()}, after the change.`),
        400: validationError,
        404: missing,
      },
    },
    remove: {
      docResponses: {
        204: noContent("Deleted. No body."),
        400: invalidId,
        404: missing,
      },
    },
  } satisfies Record<string, DocResponsesConfig>;
}

interface ObjectSchema {
  properties: Record<string, unknown>;
}

/**
 * A copy of a request body/query schema with a description on each named top-level property.
 * Descriptions are annotations, so validation is unchanged. Unknown keys throw, so a renamed field
 * can't leave a stale description behind.
 */
export function describeProps<T extends ObjectSchema>(schema: T, descriptions: Record<string, string>): T {
  const properties: Record<string, unknown> = {
    ...schema.properties,
  };
  for (const [key, description] of Object.entries(descriptions)) {
    if (!(key in properties)) throw new Error(`describeProps: no property "${key}" to describe`);
    properties[key] = {
      ...(properties[key] as Schema),
      description,
    };
  }
  return {
    ...schema,
    properties,
  };
}

/**
 * Like {@link describeProps}, but fills each property's description from the same-named field of a
 * wire type's JSDoc (`docSchemas.gen.ts`), so a request body is documented by the comments on the
 * type it writes. A description already on the schema property is kept. `overrides` win over both, and
 * are the place to say what the type's comment doesn't (create defaults, PATCH semantics). Properties
 * with no matching documented field stay undescribed.
 */
export function describeFrom<T extends ObjectSchema>(
  schema: T,
  typeName: string,
  overrides: Record<string, string> = {},
): T {
  const typeProps = (docSchemas[typeName]?.properties ?? {}) as Record<string, Schema>;
  const descriptions: Record<string, string> = {};
  for (const [key, property] of Object.entries(schema.properties)) {
    // A description written on the schema itself (e.g. a PATCH warning) outranks the type's comment.
    const own = (property as Schema).description;
    const fromType = typeProps[key]?.description;
    if (typeof own === "string") descriptions[key] = own;
    else if (typeof fromType === "string") descriptions[key] = fromType;
  }
  return describeProps(schema, {
    ...descriptions,
    ...overrides,
  });
}

/**
 * Documented responses for the image routes an entity shares (websites' favicons, YouTube channels',
 * people's and groups' avatars): upload, auto-capture, source preview, remove and serve. `entity` names
 * the 404 for the owner; `noun` is what the image is called ("favicon", "avatar").
 */
export function entityImageDocs(entity: string, noun: string) {
  const stored = obj(`Stored. Where the ${noun} is served from.`, {
    imageUrl: str(`Versioned URL of the stored ${noun} (\`…/image?v=…\`). Safe to cache.`),
  });
  const missingOwner = notFound(entity);
  const noStorage = errorResponse("Object storage isn't configured on this server (code `storageUnconfigured`).");
  return {
    upload: {
      docResponses: {
        201: stored,
        400: errorResponse(
          "No file was in the multipart body (code `noFileUploaded`), or it isn't a readable image (code `unsupportedImage`).",
        ),
        404: missingOwner,
        413: errorResponse("The file is over the upload size limit (code `imageTooLarge`)."),
        503: noStorage,
      },
    },
    auto: {
      docResponses: {
        201: stored,
        404: missingOwner,
        502: errorResponse(
          `The ${noun} couldn't be fetched. \`code\` says why: \`no_image\`, \`bad_image\`, \`blocked\` (rate limited; retry later), \`server_error\` or \`fetch_error\`.`,
        ),
        503: noStorage,
      },
    },
    sourcePreview: {
      docResponses: {
        200: obj(`The ${noun} the auto-capture would grab. Nothing is stored.`, {
          imageUrl: nullableStr(`The upstream ${noun} URL, or \`null\` when none was found.`),
        }),
        404: missingOwner,
      },
    },
    remove: {
      docResponses: {
        204: noContent("Removed. No body."),
        404: errorResponse(`There is no ${noun} to delete (code \`notFound\`).`),
      },
    },
    serve: {
      docResponses: {
        200: {
          description: `The ${noun} bytes, with its stored \`Content-Type\` and an immutable cache header.`,
          type: "string",
          format: "binary",
        },
        404: errorResponse(`No ${noun} is stored (code \`notFound\`).`),
      },
    },
  } satisfies Record<string, DocResponsesConfig>;
}

/** A 409 `Duplicate*Error`, e.g. `duplicateName("person")` → "Another person already has this name". */
export function duplicateName(entity: string): Schema {
  return errorResponse(`Another ${entity} already has this name (code \`duplicateName\`, \`params.name\`).`);
}
