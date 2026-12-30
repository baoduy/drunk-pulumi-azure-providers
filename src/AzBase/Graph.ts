/**
 * Sends one HTTPS request to Microsoft Graph v1.0 (`https://graph.microsoft.com/v1.0/<path>`)
 * with a token taken from the shared credential inside each call, and returns the parsed
 * JSON body (`undefined` when Graph returns no content). A non-2xx reply throws an `Error`
 * carrying `statusCode` and Graph's error message. The token is never returned, logged or kept.
 *
 * @internal
 */
export const graphRequest = async <T = unknown>(
  _method: string,
  _path: string,
  _body?: unknown,
): Promise<T | undefined> => {
  throw new Error('Not implemented: DRK-2827 Build');
};
