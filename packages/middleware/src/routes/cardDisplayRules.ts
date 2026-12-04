import type { FastifyInstance } from "fastify";
import type { CardDisplayConfig } from "@eesimple/types";
import {
  getCardDisplayConfig,
  updateCardDisplayConfig,
} from "@/services/cardDisplayRules";
import {
  cardDisplaySectionsSchema,
  cardImageCornersSchema,
} from "@/routes/cardFieldZonesSchema";
import { describeFrom, typeRef, validationError } from "@/routes/docResponses";

/**
 * The single Card Display config: the dynamic body `sections` (each with its own form/layout/
 * `visibleIf`), the four image corners, and the image presentation attributes. `PUT` is a partial
 * merge so each control on the settings page can auto-save its own field.
 */
const updateBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    sections: cardDisplaySectionsSchema,
    imageCorners: cardImageCornersSchema,
    imageMode: {
      type: "string",
    },
    imageVisibility: {
      type: "string",
      enum: ["shown", "image-only", "off"],
    },
    imageLayout: {
      type: "string",
      enum: ["above", "side"],
    },
    hideWebsiteForYouTube: {
      type: "boolean",
    },
  },
} as const;

/** Read/update the single card-display configuration (the former Default rule). */
export async function cardDisplayRulesRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/card-display", {
    schema: {
      tags: ["card-display"],
      summary: "Get the bookmark card display settings",
      description: "How bookmark cards are laid out: field sections, image corners and image presentation. UI configuration.",
    },
    config: {
      docResponses: {
        200: typeRef("CardDisplayConfig"),
      },
    },
  }, async () => getCardDisplayConfig());

  app.put("/api/card-display", {
    schema: {
      tags: ["card-display"],
      summary: "Update the bookmark card display settings",
      description: "A partial merge despite the PUT: only the fields sent change. Each field sent replaces its whole value.",
      body: describeFrom(updateBody, "CardDisplayConfig", {
        sections: "The card body sections, in order: each with its fields, form (inline/stacked/table), layout and optional visibility condition. Replaces the whole list.",
        imageCorners: "Fields overlaid on each corner of the card image. Replaces all four corners.",
        imageMode: "How card images are cropped: `natural`, `cropped`, `square`, `opengraph`, or a custom aspect ratio id.",
        imageVisibility: "`shown`, `image-only` (cards show just the image) or `off`.",
        imageLayout: "Image position in two-column layouts: `above` or `side`.",
        hideWebsiteForYouTube: "Hide the website pill on cards that also show a YouTube channel.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("CardDisplayConfig", "The whole config, after the change."),
        400: validationError,
      },
    },
  }, async (req) => {
    const patch = req.body as Partial<CardDisplayConfig>;
    return updateCardDisplayConfig(patch);
  });
}
