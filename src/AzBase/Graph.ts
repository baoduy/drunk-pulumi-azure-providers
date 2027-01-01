import * as pulumi from '@pulumi/pulumi';
import { getCredential } from './Helpers';

const GRAPH_ROOT = 'https://graph.microsoft.com';
const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';

/** Graph's error text from an `{ error: { message } }` body, or `undefined` for any other body. */
const graphErrorMessage = (text: string): string | undefined => {
  try {
    const message = JSON.parse(text).error.message;
    return typeof message === 'string' ? message : undefined;
  } catch {
    return undefined; // not JSON (e.g. a gateway HTML page) or no `error` object: use the status text
  }
};

/**
 * Sends one HTTPS request to Microsoft Graph (`https://graph.microsoft.com/<version>/<path>`,
 * `version` defaulting to `v1.0`) with a token taken from the shared credential inside each
 * call, and returns the parsed JSON body (`undefined` when Graph returns no content). A non-2xx reply throws an `Error`
 * carrying `statusCode` and Graph's error message. The token is never returned, logged or kept.
 *
 * @internal
 */
export const graphRequest = async <T = unknown>(
  method: string,
  path: string,
  body?: unknown,
  version: 'v1.0' | 'beta' = 'v1.0',
): Promise<T | undefined> => {
  const accessToken = await getCredential().getToken(GRAPH_SCOPE);
  if (!accessToken)
    throw new Error(`No Microsoft Graph token for ${GRAPH_SCOPE}`);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken.token}`,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${GRAPH_ROOT}/${version}/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();

  if (!response.ok) {
    const detail = graphErrorMessage(text) ?? response.statusText;
    throw Object.assign(
      new Error(
        `Graph ${method} ${path} failed with ${response.status}: ${detail}`,
      ),
      {
        statusCode: response.status,
      },
    );
  }
  return text ? (JSON.parse(text) as T) : undefined;
};

/**
 * POSTs a new Graph object to `path` (on Graph `version`, default `v1.0`) and returns the `id`
 * Graph gave it.
 *
 * @internal
 */
export const graphCreate = async (
  path: string,
  body: object,
  version: 'v1.0' | 'beta' = 'v1.0',
): Promise<string> => {
  const created = await graphRequest<{ id?: string }>(
    'POST',
    path,
    body,
    version,
  );
  if (!created?.id) throw new Error(`Graph POST ${path} returned no id`);
  return created.id;
};

/**
 * Input rules shared by the Intune role resources (DRK-2827 R1–R3): `displayName` starts with
 * `custom-` and is at most 128 characters, `description` is at most 1024 characters, and every
 * field named in `lists` is a non-empty array. A `displayName` or list Pulumi does not know yet
 * (preview) skips its rules; an unknown `description` already passes, as the placeholder is short.
 *
 * @internal
 */
export const intuneRoleFailures = (
  news: { displayName?: string; description?: string },
  lists: string[],
): pulumi.dynamic.CheckFailure[] => {
  const failures: pulumi.dynamic.CheckFailure[] = [];
  const { displayName, description } = news;
  const known = (value: unknown) => value !== pulumi.runtime.unknownValue;

  if (known(displayName)) {
    if (!displayName?.startsWith('custom-'))
      failures.push({
        property: 'displayName',
        reason: 'displayName must start with "custom-"',
      });
    else if (displayName.length > 128)
      failures.push({
        property: 'displayName',
        reason: 'displayName must be at most 128 characters',
      });
  }

  if (description !== undefined && description.length > 1024)
    failures.push({
      property: 'description',
      reason: 'description must be at most 1024 characters',
    });

  for (const property of lists) {
    const value = (news as Record<string, unknown>)[property];
    if (known(value) && (!Array.isArray(value) || value.length === 0))
      failures.push({
        property,
        reason: `${property} must list at least one item`,
      });
  }
  return failures;
};
