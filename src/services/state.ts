/**
 * Vue refs expose nested values as Proxy objects. structuredClone rejects
 * those proxies, while the lottery state only contains JSON-safe values.
 */
export function cloneState<T>(source: T): T {
  return JSON.parse(JSON.stringify(source)) as T
}
