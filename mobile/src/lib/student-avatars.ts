// A local reference cannot load an arbitrary network URL or override an uploaded image.
export function isStudentAvatar(value: string | null | undefined) {
  return !!value && /^k1:avatar:([1-9]|[12]\d|3[01])$/.test(value);
}
export function studentAvatarId(value: string | null | undefined, name: string, preference?: string | null) {
  if (isStudentAvatar(value)) return Number(value?.split(":")[2]);
  let hash = 0;
  for (const letter of name.trim().toLowerCase()) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  // Existing IDs alternate Female and Male. Only an explicit preference
  // narrows the set, and a saved choice always wins.
  const style = preference?.trim().toLowerCase();
  if (style === "female" || style === "male") return (hash % 15) * 2 + (style === "female" ? 1 : 2);
  return (hash % 30) + 1;
}
