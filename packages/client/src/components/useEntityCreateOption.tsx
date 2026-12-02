import type {
  Category, CustomProperty, GenreMood, Group, GroupType, Language, Location,
  LocationRelation, MediaType, Newsletter, Person, PlaceType, Tag,
  Website, YouTubeChannel,
} from "@eesimple/types";
import type { ComponentType, ReactNode } from "react";

import { useState } from "react";

import { useTranslation } from "react-i18next";

import { AddCategoryModal } from "./AddCategoryModal";
import { AddCustomPropertyModal } from "./AddCustomPropertyModal";
import { AddGenreMoodModal } from "./AddGenreMoodModal";
import { AddGroupModal } from "./AddGroupModal";
import { AddGroupTypeModal } from "./AddGroupTypeModal";
import { AddLanguageModal } from "./AddLanguageModal";
import { AddLocationModal } from "./AddLocationModal";
import { AddLocationRelationModal } from "./AddLocationRelationModal";
import { AddMediaTypeModal } from "./AddMediaTypeModal";
import { AddNewsletterModal } from "./AddNewsletterModal";
import { AddPersonModal } from "./AddPersonModal";
import { AddPlaceTypeModal } from "./AddPlaceTypeModal";
import { AddTagModal } from "./AddTagModal";
import { AddWebsiteModal } from "./AddWebsiteModal";
import { AddYouTubeChannelModal } from "./AddYouTubeChannelModal";

/** What each creatable entity's Add-modal hands back to the opener. */
interface CreatedByEntity {
  "tag": Tag;
  "person": Person;
  "place-type": PlaceType;
  "location-relation": LocationRelation;
  "category": Category;
  "media-type": MediaType;
  "genre-mood": GenreMood;
  "language": Language;
  "website": Website;
  "youtube-channel": YouTubeChannel;
  "group": Group;
  "group-type": GroupType;
  "newsletter": Newsletter;
  "location": Location;
  "custom-property": CustomProperty;
}

export type CreatableEntityKind = keyof CreatedByEntity;

interface CreateModalProps<T> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (created: T) => void;
  /** The text the user had typed into the picker's search box when they chose "Create …". */
  initialQuery?: string;
}

/**
 * The creatable-entity registry: one entry per entity kind an entity picker can mint inline.
 * Growing it is one line here (the Add-modals all share the open/onOpenChange/onCreated contract) —
 * see the `combobox-new-entity-creation` skill.
 */
const CREATABLE_ENTITY_PICKERS: {
  [K in CreatableEntityKind]: {
    createLabel: string;
    Modal: ComponentType<CreateModalProps<CreatedByEntity[K]>>;
  };
} = {
  "tag": {
    createLabel: "Create tag",
    Modal: AddTagModal,
  },
  "person": {
    createLabel: "Create person",
    Modal: AddPersonModal,
  },
  "place-type": {
    createLabel: "Create place type",
    Modal: AddPlaceTypeModal,
  },
  "location-relation": {
    createLabel: "Create location relation",
    Modal: AddLocationRelationModal,
  },
  "category": {
    createLabel: "Create category",
    Modal: AddCategoryModal,
  },
  "media-type": {
    createLabel: "Create media type",
    Modal: AddMediaTypeModal,
  },
  "genre-mood": {
    createLabel: "Create entry",
    Modal: AddGenreMoodModal,
  },
  "language": {
    createLabel: "Create language",
    Modal: AddLanguageModal,
  },
  "website": {
    createLabel: "Create website",
    Modal: AddWebsiteModal,
  },
  "youtube-channel": {
    createLabel: "Add channel",
    Modal: AddYouTubeChannelModal,
  },
  "group": {
    createLabel: "Create group",
    Modal: AddGroupModal,
  },
  "group-type": {
    createLabel: "Create group type",
    Modal: AddGroupTypeModal,
  },
  "newsletter": {
    createLabel: "Create import group",
    Modal: AddNewsletterModal,
  },
  "location": {
    createLabel: "Create location",
    Modal: AddLocationModal,
  },
  "custom-property": {
    createLabel: "Create property",
    Modal: AddCustomPropertyModal,
  },
};

/**
 * The one sanctioned way to give a Combobox/MultiCombobox/TreeMultiCombobox inline entity
 * creation: returns the `createOption` to pass to the picker and the mounted Add-modal element to
 * render beside it, wired to the registry's modal for `entity`. A picker for a user-creatable
 * entity must use this rather than hand-rolling modal state (or omitting create entirely).
 */
export function useEntityCreateOption<K extends CreatableEntityKind>(
  entity: K,
  onCreated: (created: CreatedByEntity[K]) => void,
): {
  createOption: { label: string;
    onSelect: (searchTerm?: string) => void; };
  modal: ReactNode;
} {
  const [open, setOpen] = useState(false);
  const [initialQuery, setInitialQuery] = useState("");
  const {
    t,
  } = useTranslation();
  const {
    createLabel, Modal,
  } = CREATABLE_ENTITY_PICKERS[entity];
  return {
    createOption: {
      label: t(createLabel),
      onSelect: (searchTerm) => {
        setInitialQuery(searchTerm?.trim() ?? "");
        setOpen(true);
      },
    },
    modal: (
      <Modal
        open={open}
        onOpenChange={setOpen}
        onCreated={onCreated}
        initialQuery={initialQuery}
      />
    ),
  };
}
