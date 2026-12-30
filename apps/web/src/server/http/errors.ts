export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what = "That record") => new AppError(404, "NOT_FOUND", `${what} does not exist`);
export const conflict = (message: string) => new AppError(409, "CONFLICT", message);
export const invalid = (message: string, fields: Record<string, string> = {}) => new AppError(422, "INVALID", message, fields);
export const forbidden = (message = "You do not have permission to do this") => new AppError(403, "FORBIDDEN", message);
