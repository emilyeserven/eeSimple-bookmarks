import type { FastifyInstance } from "fastify";
import type {
  CreateLocationChainInput,
  CreateLocationInput,
  SetLocationAncestorsInput,
  UpdateLocationInput,
} from "@eesimple/types";
import {
  autofillLocationWikipediaLinks,
  bulkDeleteLocations,
  createLocation,
  createLocationWithAncestors,
  deleteLocation,
  ensureLocationBoundary,
  getLocationTree,
  listLocations,
  refreshLocationCoordinates,
  setLocationAncestors,
  updateLocation,
} from "@/services/locations";
import { geocodeLocation } from "@/services/geocoding";
import { wikidataGeocode } from "@/services/wikidataGeocoding";
import { labeledWebsitesSchema } from "@/routes/labeledWebsitesSchema";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, errorResponse, invalidId, listOf, notFound, typeRef, validationError } from "@/routes/docResponses";

const locationParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const alternateNamesSchema = {
  type: "array",
  items: {
    type: "object",
    required: ["value"],
    additionalProperties: false,
    properties: {
      value: {
        type: "string",
        minLength: 1,
      },
      style: {
        type: "string",
        nullable: true,
      },
    },
  },
} as const;

/** A GeoJSON area outline (Polygon / MultiPolygon) captured from a geocoding candidate. */
const boundarySchema = {
  type: "object",
  nullable: true,
  required: ["type", "coordinates"],
  additionalProperties: false,
  properties: {
    type: {
      type: "string",
      enum: ["Polygon", "MultiPolygon"],
    },
    // Nested coordinate arrays; left untyped (GeoJSON ring depth varies by geometry type).
    coordinates: {
      type: "array",
    },
  },
} as const;

/** The editable location columns shared by create and update bodies. */
const locationFields = {
  englishName: {
    type: "string",
    nullable: true,
  },
  description: {
    type: ["string", "null"],
  },
  alternateNames: alternateNamesSchema,
  latitude: {
    type: "number",
    nullable: true,
  },
  longitude: {
    type: "number",
    nullable: true,
  },
  mapUrl: {
    type: "string",
    nullable: true,
  },
  plusCode: {
    type: "string",
    nullable: true,
  },
  placeType: {
    type: "string",
    nullable: true,
  },
  countryCode: {
    type: "string",
    nullable: true,
  },
  boundary: boundarySchema,
  wikidataId: {
    type: "string",
    nullable: true,
  },
  usesWikidataCoordinates: {
    type: "boolean",
  },
  hiddenOnMainMap: {
    type: "boolean",
  },
  officialLink: {
    type: "string",
    nullable: true,
  },
  wikipediaLinkEn: {
    type: "string",
    nullable: true,
  },
  wikipediaLinkLocal: {
    type: "string",
    nullable: true,
  },
  sortOrder: {
    type: "integer",
  },
  parentId: {
    type: "string",
    format: "uuid",
    nullable: true,
  },
  tagIds: {
    type: "array",
    items: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createLocationBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    ...locationFields,
  },
} as const;

const updateLocationBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    ...locationFields,
    labeledWebsites: labeledWebsitesSchema,
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const createChainBody = {
  type: "object",
  required: ["location"],
  additionalProperties: false,
  properties: {
    location: createLocationBody,
    ancestors: {
      type: "array",
      items: createLocationBody,
    },
    parentId: {
      type: "string",
      format: "uuid",
      nullable: true,
    },
  },
} as const;

const setAncestorsBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    ancestors: {
      type: "array",
      items: createLocationBody,
    },
    parentId: {
      type: "string",
      format: "uuid",
      nullable: true,
    },
  },
} as const;

const lookupQuery = {
  type: "object",
  required: ["q"],
  properties: {
    q: {
      type: "string",
    },
    // Forces the Wikidata fallback instead of the default Nominatim-first auto path, for the
    // "Search Wikidata instead" action in the lookup box's button group.
    source: {
      type: "string",
      enum: ["wikidata"],
    },
  },
} as const;

const docs = crudDocs("Location", "Location");
const locationCycle = errorResponse("The new parent is the location itself or one of its descendants (code `cycle`).");
const refreshDocs = {
  docResponses: {
    200: typeRef("Location", "The location after the refresh, unchanged when nothing was found."),
    400: invalidId,
    404: notFound("Location"),
  },
};

/** Routes for the Locations taxonomy, mounted under `/api/locations`. */
export async function locationRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/locations", "locations", bulkDeleteLocations);

  app.get("/api/locations", {
    schema: {
      tags: ["locations"],
      summary: "List locations",
      description: "Every location as a flat list, with coordinates, place type and bookmark counts. Use `parentId` to rebuild the hierarchy, or call `GET /api/locations/tree`.",
    },
    config: docs.list,
  }, async () => listLocations());

  app.get("/api/locations/tree", {
    schema: {
      tags: ["locations"],
      summary: "Get the location tree",
      description: "Every location nested under its parent (`children`).",
    },
    config: {
      docResponses: {
        200: listOf("LocationNode", "The root locations, each with its descendants nested in `children`."),
      },
    },
  }, async () => getLocationTree());

  app.get("/api/locations/lookup", {
    schema: {
      tags: ["locations"],
      summary: "Search a place by name (geocoding)",
      description: "Read-only: returns candidate places with coordinates and ancestor chains to create a location from. Stores nothing.",
      querystring: describeProps(lookupQuery, {
        q: "Place to search for, e.g. `Hagi, Yamaguchi`.",
        source: "`wikidata` searches Wikidata only. Omit for the default: OpenStreetMap Nominatim first, Wikidata as fallback.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("LocationLookupResult"),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      q, source,
    } = req.query as { q: string;
      source?: "wikidata"; };
    return source === "wikidata" ? wikidataGeocode(q) : geocodeLocation(q);
  });

  app.post("/api/locations", {
    schema: {
      tags: ["locations"],
      summary: "Create a location",
      description: "Creates one location. To create it along with its parents (city → prefecture → country) in one call, use `POST /api/locations/chain`.",
      body: describeFrom(createLocationBody, "Location", {
        englishName: "English name, e.g. resolved from the lookup. Stored as the location's English name.",
      }),
    },
    config: docs.create,
  }, async (req, reply) => {
    const location = await createLocation(req.body as CreateLocationInput);
    return reply.code(201).send(location);
  });

  app.post("/api/locations/chain", {
    schema: {
      tags: ["locations"],
      summary: "Create a location with its ancestors",
      description: "Creates the leaf and any missing ancestors, reusing ones that already exist by name under the same parent. Returns the leaf.",
      body: describeFrom(createChainBody, "CreateLocationChainInput", {
        location: "The leaf location to create (e.g. the city). Same fields as `POST /api/locations`.",
        ancestors: "Ancestors from the immediate parent up to the root, each with the same fields as `POST /api/locations`. One with the same name under the resolved parent is reused, not duplicated.",
      }),
    },
    config: {
      docResponses: {
        201: typeRef("Location", "Created. The leaf location."),
        400: validationError,
      },
    },
  }, async (req, reply) => {
    const location = await createLocationWithAncestors(req.body as CreateLocationChainInput);
    return reply.code(201).send(location);
  });

  app.post("/api/locations/:id/ancestors", {
    schema: {
      tags: ["locations"],
      summary: "Rebuild an existing location's ancestors",
      description: "Creates or reuses the given ancestor chain, then moves the location under the nearest one.",
      params: locationParams,
      body: describeFrom(setAncestorsBody, "SetLocationAncestorsInput", {
        ancestors: "Ancestors from the immediate parent up to the root, each with the same fields as `POST /api/locations`. Reused by name under the resolved parent. Empty with no `parentId` moves the location to the root.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("Location", "The location after the move."),
        400: locationCycle,
        404: notFound("Location"),
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const location = await setLocationAncestors(id, req.body as SetLocationAncestorsInput);
    if (!location) throw new NotFoundError("Location");
    return location;
  });

  app.patch("/api/locations/:id", {
    schema: {
      tags: ["locations"],
      summary: "Update a location",
      description: "Partial update. `parentId` moves the location (with its descendants). List fields (`alternateNames`, `tagIds`, `labeledWebsites`) replace the whole list.",
      params: locationParams,
      body: describeFrom(updateLocationBody, "Location", {
        englishName: "English name, e.g. resolved from the lookup. Stored as the location's English name.",
        parentId: "New parent location id, or `null` for the root. The location's descendants move with it.",
        tagIds: "Tags for this location. Replaces the full set; omit to leave unchanged.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        400: locationCycle,
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const location = await updateLocation(id, req.body as UpdateLocationInput);
    if (!location) throw new NotFoundError("Location");
    return location;
  });

  app.post("/api/locations/:id/refresh-boundary", {
    schema: {
      tags: ["locations"],
      summary: "Fetch a location's map outline if missing",
      description: "Looks up and stores the area outline (GeoJSON) when the location has none. A location that already has one is returned unchanged.",
      params: locationParams,
    },
    config: refreshDocs,
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const location = await ensureLocationBoundary(id);
    if (!location) throw new NotFoundError("Location");
    return location;
  });

  app.post("/api/locations/:id/refresh-coordinates", {
    schema: {
      tags: ["locations"],
      summary: "Re-geocode a location",
      description: "Re-geocodes the location by its name and overwrites its coordinates, map URL and outline.",
      params: locationParams,
    },
    config: refreshDocs,
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const location = await refreshLocationCoordinates(id);
    if (!location) throw new NotFoundError("Location");
    return location;
  });

  app.post("/api/locations/:id/autofill-wikipedia-links", {
    schema: {
      tags: ["locations"],
      summary: "Fill a location's Wikipedia links from Wikidata",
      description: "Fills the English and local Wikipedia links when they're empty. Never overwrites a link that's already set.",
      params: locationParams,
    },
    config: refreshDocs,
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const location = await autofillLocationWikipediaLinks(id);
    if (!location) throw new NotFoundError("Location");
    return location;
  });

  app.delete("/api/locations/:id", {
    schema: {
      tags: ["locations"],
      summary: "Delete a location and its descendants",
      description: "Deletes the location AND every location under it, and removes them from their bookmarks.",
      params: locationParams,
    },
    config: docs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteLocation(id);
    if (!deleted) throw new NotFoundError("Location");
    return reply.code(204).send();
  });
}
