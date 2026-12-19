/** Display only explicitly configured public support names. Never infer from an email,
 * username or private profile, and never serialize the underlying staff ID. */
export function supportAliasLookup(config: string | undefined) {
  const names = new Map<string,string>();
  if (config) {
    try {
      const values: unknown = JSON.parse(config);
      if (values && typeof values === "object" && !Array.isArray(values)) {
        for (const [id, value] of Object.entries(values)) {
          if (typeof value === "string" && /^[\p{L}][\p{L}\p{M}’'-]{0,30}$/u.test(value)) names.set(id, value);
        }
      }
    } catch { /* Keep the team label when the configuration is invalid. */ }
  }
  return (id: string | null) => id ? names.get(id) ?? null : null;
}
