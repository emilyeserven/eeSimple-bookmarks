import type { ListSelection } from "../../lib/useListSelection";
import type { BulkDeleteResult } from "@eesimple/types";
import type { UseMutationResult } from "@tanstack/react-query";

import { BulkActionBar } from "./BulkActionBar";
import { TaxonomyBulkActions } from "./TaxonomyBulkActions";

interface TaxonomyBulkBarProps {
  selection: ListSelection;
  /** Count of selectable (deletable) items, for the "Select all N" affordance. */
  totalSelectable: number;
  bulkDelete: UseMutationResult<BulkDeleteResult[], Error, string[]>;
  /** Singular/plural noun for the confirm copy, e.g. ["website", "websites"]. */
  noun: [string, string];
  /** Optional extra sentence for the delete confirm (e.g. what happens to children). */
  deleteNote?: string;
}

/** Drop-in bulk-delete bar for a taxonomy listing: pairs the shared action bar with a delete action. */
export function TaxonomyBulkBar({
  selection,
  totalSelectable,
  bulkDelete,
  noun,
  deleteNote,
}: TaxonomyBulkBarProps) {
  return (
    <BulkActionBar
      count={selection.count}
      totalSelectable={totalSelectable}
      allSelected={selection.allSelected}
      onSelectAll={selection.selectAll}
      onClear={selection.clear}
    >
      <TaxonomyBulkActions
        ids={selection.selectedIds}
        bulkDelete={bulkDelete}
        noun={noun}
        deleteNote={deleteNote}
        onDone={selection.clear}
      />
    </BulkActionBar>
  );
}
