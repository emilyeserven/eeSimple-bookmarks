import type { SwaggerTransform } from "@fastify/swagger";
import type { FastifySchema } from "fastify";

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

type Schema = Record<string, unknown>;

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
