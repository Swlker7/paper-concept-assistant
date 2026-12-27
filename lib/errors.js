/** Domain error with a stable machine-readable code and a user-facing message. */
export class PaperError extends Error {
  /**
   * @param {string} message user-facing message
   * @param {string} [code] stable code for tests and callers
   * @param {ErrorOptions} [options]
   */
  constructor(message, code = 'invalid', options) {
    super(message, options)
    this.name = 'PaperError'
    this.code = code
  }
}
