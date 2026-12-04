/** Same-origin workspace documents only; never API paths or external redirects. */
export function safeWorkspaceReturnTo(raw: string | null): string {
  if (!raw || /[\\\u0000-\u001f\u007f]/.test(raw) ||
      !/^\/(?:personal|organization|platform)\/?(?:[?#]|$)/.test(raw)) {
    return "/personal"
  }
  return raw
}
