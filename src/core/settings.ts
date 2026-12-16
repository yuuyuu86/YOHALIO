/**
 * A stored setting over its default: objects are merged (new fields get their defaults); numbers, strings, booleans and lists are taken as stored.
 * (Merging everything as objects once turned a stored number 2 into {} and a stored list into an object.)
 */
export function mergeSetting<T>(fallback: T, stored: unknown): T {
  const isObj = (x: unknown) => typeof x === 'object' && x !== null && !Array.isArray(x);
  if (isObj(fallback) && isObj(stored)) return { ...(fallback as object), ...(stored as object) } as T;
  if (stored === null || stored === undefined) return fallback;
  return stored as T;
}
