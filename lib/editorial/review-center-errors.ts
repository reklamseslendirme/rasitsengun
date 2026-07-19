export class EditorialReviewCenterError extends Error {
  constructor(
    public readonly code:
      | "INVALID_FILTER"
      | "INVALID_PAGINATION"
      | "ITEM_NOT_FOUND"
      | "CURRENT_REVISION_MISSING"
      | "TARGET_LINK_MISSING"
      | "READ_FAILED",
    message = "Editorial review center read failed."
  ) {
    super(message);
    this.name = "EditorialReviewCenterError";
  }
}

export function reviewCenterError(code: EditorialReviewCenterError["code"], message?: string) {
  return new EditorialReviewCenterError(code, message);
}
