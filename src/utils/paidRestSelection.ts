/** Validate the employee IDs HR explicitly selected for one Service. */
export function paidRestSelection(assignedIds: readonly string[], selectedIds: readonly string[]): string[] {
  if (selectedIds.length === 0) throw new Error("Select at least one assigned employee for Paid Rest.");
  const assigned = new Set(assignedIds);
  if (new Set(selectedIds).size !== selectedIds.length || selectedIds.some(id => !assigned.has(id))) {
    throw new Error("Paid Rest employees must be selected from the assigned Service employees.");
  }
  return [...selectedIds];
}
