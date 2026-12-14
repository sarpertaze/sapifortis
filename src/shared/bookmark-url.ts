// Bookmark identity includes a simple document anchor but excludes transient sign-in data.
export function bookmarkAddress(raw: string): string {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid bookmark address.');
  if (!/^#[\p{L}\p{N}_.~-]{1,96}$/u.test(url.hash)) url.hash = '';
  for (const key of new Set(url.searchParams.keys())) {
    if (/^(?:(?:access|refresh|id|oauth|auth|security).?token|token|auth|authorization|code|password|passwd|session(?:[-_. ]?id)?|sig(?:nature)?|jwt|api.?key|samlresponse)$/iu.test(key)) {
      url.searchParams.delete(key);
    }
  }
  return url.href;
}
