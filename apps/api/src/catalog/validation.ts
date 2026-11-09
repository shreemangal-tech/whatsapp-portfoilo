import { invalidCatalogInput } from './catalog.errors.js';

export function parseCatalogInput<T>(
  result:
    | { success: true; data: T }
    | {
        success: false;
        error: {
          issues: readonly {
            code: string;
            message: string;
            path: PropertyKey[];
          }[];
        };
      },
): T {
  if (result.success) return result.data;
  throw invalidCatalogInput(
    result.error.issues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      path: issue.path.map(String),
    })),
  );
}
