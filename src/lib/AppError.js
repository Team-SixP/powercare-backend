// The central error handler turns this into { error: { code, message, details? } }.
export class AppError extends Error {
  /**
   * @param {number} status HTTP status code, e.g. 404
   * @param {string} code Stable error code, e.g. 'REPORT_NOT_FOUND'
   * @param {string} message Human-readable message, safe to show to clients
   * @param {unknown} [details] Optional extra data (e.g. validation issues)
   */
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
