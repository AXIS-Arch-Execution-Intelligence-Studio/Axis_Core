/** A failure pulling from Slack / GitHub, already worded for the person using the app. */
export class ConnectorError extends Error {
  /** short machine code, e.g. "invalid_auth", "rate_limited" */
  code: string
  /** the token is no longer good — the user has to connect again; retrying will not help */
  needsReauth: boolean

  constructor(message: string, code: string, needsReauth = false) {
    super(message)
    this.name = 'ConnectorError'
    this.code = code
    this.needsReauth = needsReauth
  }
}
