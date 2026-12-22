import type { Request } from "express";

/// Express 5 types a route parameter as `string | string[]` (the array form
/// is for wildcard routes). Ours are all single segments, so take the string.
export function param(req: Request, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
