import type { DocResponsesConfig } from "./docResponses";
import { arr, bool, errorResponse, nullableStr, num, obj, str } from "./docResponses";

/**
 * Documentation-only response schemas for the bookmark reading-state routes and the whole-bookmark
 * PATCH (see `docResponses.ts`). They mirror `BookmarkReadingState` and the reading-related slice of
 * `Bookmark` in `@eesimple/types`.
 */

const strings = (description: string) => arr(description, {
  type: "string",
});

const readingSection = obj("One section entry, flattened in reading order.", {
  id: str("Section id: pass it as `{sectionId}`, in `ids`, or as `upTo`."),
  name: str("Display name, e.g. `Chapter 15`."),
  propertyId: str("The sections property it belongs to (the `?propertyId` value when an id is ambiguous)."),
  parentId: nullableStr("The tier-1 entry's id for a child; null for a tier-1 entry."),
  completed: bool("Whether it is finished."),
  startValue: str("Positional value (page, timestamp), or empty for a name-only entry."),
  endValue: str("End value, when set."),
  url: str("Link, when set."),
});

const readingState = obj("A bookmark's compact reading state.", {
  id: str("Bookmark id."),
  title: str("Bookmark title."),
  url: nullableStr("Bookmark URL."),
  sections: arr("Every section entry, flat, in reading order.", readingSection),
  nextUnread: {
    ...readingSection,
    nullable: true,
    description: "The first leaf not completed and not excluded from progress; null when all are done.",
  },
  progress: arr("Progress (itemInItems) values.", obj("One progress value.", {
    propertyId: str("Progress property id."),
    propertySlug: nullableStr("Its slug; use it (or the id) as `{property}`."),
    propertyName: str("Display name."),
    current: num("Current count."),
    total: num("Total count."),
    derived: bool("True when recomputed from an exhaustive sections list: a PUT is a 400, mark sections instead."),
  })),
  choices: arr("Every choices value, plus Content Status even when unset.", obj("One choices property.", {
    propertyId: str("Choices property id."),
    propertySlug: nullableStr("Its slug, e.g. `content-status`."),
    propertyName: str("Display name."),
    values: strings("Current option values."),
    options: arr("The only values a PUT accepts (by `value` or `label`).", obj("One option.", {
      value: str("Option value (slug)."),
      label: str("Option label."),
    })),
  })),
});

const sectionEntry = obj("A section entry (tier-1, with optional children).", {
  id: str("Entry id."),
  name: str("Display name."),
  type: str("How `startValue` is read: page, timestamp, url or name-only."),
  startValue: str("Positional value."),
  endValue: str("End value, when set."),
  completed: bool("Finished."),
  children: arr("Child entries (one level).", obj("A child entry.", {})),
});

/** The reading-related slice of the hydrated `Bookmark`; the real object has many more fields. */
const bookmark = obj("The updated, hydrated bookmark. Only the fields relevant to reading progress are listed; "
  + "the response carries the full bookmark (taxonomies, images, every custom-property value).", {
  id: str("Bookmark id."),
  title: str("Title."),
  url: nullableStr("URL."),
  description: nullableStr("Description."),
  sectionsValues: arr("Sections property values.", obj("One sections property's value.", {
    propertyId: str("Sections property id."),
    exhaustive: bool("True when the list is complete; derived progress is computed only from exhaustive lists."),
    sections: arr("The entries.", sectionEntry),
  })),
  progressValues: arr("Progress (itemInItems) values.", obj("One progress value.", {
    propertyId: str("Progress property id."),
    current: num("Current count."),
    total: num("Total count."),
  })),
  choicesValues: arr("Choices values.", obj("One choices value.", {
    propertyId: str("Choices property id."),
    values: strings("Selected option values (slugs)."),
  })),
  createdAt: str("Created (ISO)."),
  updatedAt: str("Last changed (ISO)."),
});

const notFound = errorResponse("`Bookmark not found`, `Section not found: …` or `Custom property not found` (`code: notFound`).");

export const readingStateDocs: DocResponsesConfig = {
  docResponses: {
    200: readingState,
    400: errorResponse("The id is not a UUID (`code: schemaValidation`)."),
    404: errorResponse("`Bookmark not found` (`code: notFound`)."),
  },
};

function writeDocs(ok: string, rejected: string): DocResponsesConfig {
  return {
    docResponses: {
      200: {
        ...bookmark,
        description: ok,
      },
      400: errorResponse(rejected),
      404: notFound,
    },
  };
}

export const updateSectionDocs = writeDocs(
  "Written. Completing a tier-1 entry completed its children too; derived progress was recomputed.",
  "Invalid body, or `Section id is ambiguous across sections properties; pass propertyId` (params carry the id).",
);

export const updateSectionsDocs = writeDocs(
  "Written (all-or-nothing). Derived progress was recomputed.",
  "`Give exactly one of ids or upTo`, an ambiguous section id (pass `?propertyId`), or an invalid body.",
);

export const setProgressDocs = writeDocs(
  "Written.",
  "`Property \"…\" is derived from this bookmark's sections; mark sections complete instead`, "
  + "`total is required when the bookmark has no progress value yet`, a property of the wrong type, or an invalid body.",
);

export const setChoicesDocs = writeDocs(
  "Written.",
  "`Unknown option(s) for \"…\": …. Valid: …`, a property of the wrong type, or an invalid body.",
);

export const getBookmarkDocs: DocResponsesConfig = {
  docResponses: {
    200: {
      ...bookmark,
      description: "The hydrated bookmark (full object; reading-related fields listed).",
    },
    400: errorResponse("The id is not a UUID."),
    404: errorResponse("`Bookmark not found`."),
  },
};

export const patchBookmarkDocs: DocResponsesConfig = {
  docResponses: {
    200: {
      ...bookmark,
      description: "The updated bookmark. Every `*Values` array you sent replaced ALL values of that type.",
    },
    400: errorResponse("An invalid URL or body."),
    404: errorResponse("`Bookmark not found`."),
    500: errorResponse("A duplicated or malformed `*Values` entry failed the insert (e.g. the same `propertyId` twice)."),
  },
};
