/**
 * Ignore native text selection and editable controls when handling list shortcuts.
 *
 * **Example** (Input is editable)
 *
 * ```ts
 * import { isEditableKeyboardTarget } from "./DownloadEditableTarget.web.model.js"
 * const input = document.createElement("input")
 * isEditableKeyboardTarget(input) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isEditableKeyboardTarget = (target: EventTarget | null): boolean => {
  if (target === null) {
    return false;
  }
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable === true) {
    return true;
  }
  const tagName = target.tagName;
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
};
