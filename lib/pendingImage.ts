/**
 * In-memory handoff for passing a selected/dropped/pasted image File across
 * client-side SPA navigations (e.g. SmartInput -> /ocr/) without hitting
 * sessionStorage's ~5 MB quota on large camera photos.
 */
let pendingImageFile: File | null = null;

export function setPendingImage(file: File | null) {
  pendingImageFile = file;
}

export function consumePendingImage(): File | null {
  const file = pendingImageFile;
  pendingImageFile = null;
  return file;
}
