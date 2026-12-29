export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}
export const notFound = (what = "Record") => new AppError(404, "not_found", `${what} not found.`);
export const forbidden = (msg = "Your role does not allow this.") => new AppError(403, "forbidden", msg);
export const badRequest = (msg: string, details?: unknown) => new AppError(400, "bad_request", msg, details);
export const conflict = (msg: string, details?: unknown) => new AppError(409, "conflict", msg, details);
export const notConfigured = (msg: string) => new AppError(409, "not_configured", msg);

/** A job error that must not be retried automatically. */
export class PermanentError extends Error {
  name = "PermanentError";
}
