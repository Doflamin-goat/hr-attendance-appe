export type UploadedHistoryItem = { id: string; fileName: string; uploadedAt: string };

export function sortUploadedHistory<T extends UploadedHistoryItem>(files: T[]) {
  return [...files].sort((a, b) => {
    const aTime = Date.parse(a.uploadedAt);
    const bTime = Date.parse(b.uploadedAt);
    const aValid = Number.isFinite(aTime);
    const bValid = Number.isFinite(bTime);
    if (aValid && bValid && aTime !== bTime) return bTime - aTime;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return b.id.localeCompare(a.id);
  });
}

export function filterUploadedHistory<T extends UploadedHistoryItem>(
  files: T[],
  search: string,
  year: string,
  month: string,
) {
  const query = search.trim().toLocaleLowerCase();
  return files.filter((file) => {
    if (query && !file.fileName.toLocaleLowerCase().includes(query)) return false;
    const uploaded = new Date(file.uploadedAt);
    if (!Number.isFinite(uploaded.getTime())) return year === "all" && month === "all";
    if (year !== "all" && String(uploaded.getFullYear()) !== year) return false;
    const monthKey = `${uploaded.getFullYear()}-${String(uploaded.getMonth() + 1).padStart(2, "0")}`;
    return month === "all" || monthKey === month;
  });
}

export function paginateUploadedHistory<T>(files: T[], page: number, pageSize = 10) {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const safePage = Math.max(1, Math.floor(page));
  const start = (safePage - 1) * safePageSize;
  return files.slice(start, start + safePageSize);
}
