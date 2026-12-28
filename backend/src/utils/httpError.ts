/** Thrown by services. The error handler in server.ts turns it into an HTTP response. */
export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
