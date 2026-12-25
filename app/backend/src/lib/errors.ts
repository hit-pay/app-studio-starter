/** A problem the user should see: the message reaches the page, with this HTTP status. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}
