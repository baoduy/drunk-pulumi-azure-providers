import * as pulumi from '@pulumi/pulumi';
import { expect } from 'chai';
import sinon from 'sinon';
import { getCredential } from '../src/AzBase/Helpers';

/**
 * Shared fixture for the Microsoft Graph tests (DRK-2827). No network, no credentials:
 * `globalThis.fetch` and the shared credential's `getToken` are stubbed, and every
 * expected URL, method and body field is a literal from the spec.
 */

export const GRAPH_V1 = 'https://graph.microsoft.com/v1.0';
export const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';
export const TOKEN = 'test-graph-token';

export interface GraphStub {
  fetch: sinon.SinonStub;
  getToken: sinon.SinonStub;
}

/** Call in `beforeEach`; `sinon.restore()` in `afterEach` undoes it. */
export const stubGraph = (): GraphStub => ({
  getToken: sinon
    .stub(getCredential(), 'getToken')
    .resolves({ token: TOKEN, expiresOnTimestamp: Date.now() + 3_600_000 }),
  fetch: sinon.stub(globalThis, 'fetch'),
});

/** A Graph reply; no `body` means an empty reply (204 No Content). */
export const graphReply = (status: number, body?: unknown): Response =>
  body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });

/** A Graph error reply in Graph's `{ error: { code, message } }` shape. */
export const graphError = (status: number, message: string): Response =>
  graphReply(status, { error: { code: 'TestError', message } });

export interface SentRequest {
  method: string;
  url: string;
  authorization: string | null;
  contentType: string | null;
  body: any;
}

/** What the code under test passed to `fetch` on its `call`-th call. */
export const sentRequest = (fetch: sinon.SinonStub, call = 0): SentRequest => {
  const [input, init = {}] = fetch.getCall(call).args as [
    unknown,
    RequestInit?,
  ];
  const headers = new Headers(init.headers);
  return {
    method: (init.method ?? 'GET').toUpperCase(),
    url: String(input),
    authorization: headers.get('authorization'),
    contentType: headers.get('content-type'),
    body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
  };
};

/** The value a promise rejects with; fails the test when it resolves. */
export const rejectionOf = async (promise: Promise<unknown>): Promise<any> => {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('expected the promise to reject, but it resolved');
};

/** Property names of the failures a `check` reported (`[]` when it passed). */
export const failedProperties = (
  result: pulumi.dynamic.CheckResult,
): string[] => (result.failures ?? []).map((f) => f.property);

type Check = (news: any) => Promise<pulumi.dynamic.CheckResult>;

/** R1 and R2 — shared by both Intune resources (spec §6, input domain D1 and D2). */
export const itValidatesNameAndDescription = (check: Check, valid: object) => {
  describe('displayName must start with "custom-" (R1, D1)', () => {
    it('accepts "custom-x"', async () => {
      const result = await check({ ...valid, displayName: 'custom-x' });
      expect(failedProperties(result)).to.deep.equal([]);
    });

    for (const displayName of ['Custom-x', 'x', '']) {
      it(`rejects "${displayName}" naming displayName`, async () => {
        const result = await check({ ...valid, displayName });
        expect(failedProperties(result)).to.deep.equal(['displayName']);
      });
    }
  });

  describe('length limits (R2, D2)', () => {
    it('accepts a 128-character displayName', async () => {
      const displayName = 'custom-' + 'a'.repeat(121);
      const result = await check({ ...valid, displayName });
      expect(failedProperties(result)).to.deep.equal([]);
    });

    it('rejects a 129-character displayName naming displayName', async () => {
      const displayName = 'custom-' + 'a'.repeat(122);
      const result = await check({ ...valid, displayName });
      expect(failedProperties(result)).to.deep.equal(['displayName']);
    });

    it('accepts no description', async () => {
      const news: Record<string, unknown> = { ...valid };
      delete news.description;
      const result = await check(news);
      expect(failedProperties(result)).to.deep.equal([]);
    });

    it('accepts a 1024-character description', async () => {
      const result = await check({ ...valid, description: 'd'.repeat(1024) });
      expect(failedProperties(result)).to.deep.equal([]);
    });

    it('rejects a 1025-character description naming description', async () => {
      const result = await check({ ...valid, description: 'd'.repeat(1025) });
      expect(failedProperties(result)).to.deep.equal(['description']);
    });
  });

  it('returns the inputs unchanged when they are valid', async () => {
    const result = await check(valid);
    expect(result.inputs).to.deep.equal(valid);
  });
};

/** R3 — a required list: absent or empty fails naming the field, one item passes (D3). */
export const itRequiresList = (check: Check, valid: object, field: string) => {
  describe(`${field} is required and non-empty (R3, D3)`, () => {
    it(`rejects an absent ${field} naming it`, async () => {
      const news: Record<string, unknown> = { ...valid };
      delete news[field];
      const result = await check(news);
      expect(failedProperties(result)).to.deep.equal([field]);
    });

    it(`rejects an empty ${field} naming it`, async () => {
      const result = await check({ ...valid, [field]: [] });
      expect(failedProperties(result)).to.deep.equal([field]);
    });

    it(`accepts a ${field} with one item`, async () => {
      const result = await check({
        ...valid,
        [field]: ['00000000-0000-0000-0000-000000000001'],
      });
      expect(failedProperties(result)).to.deep.equal([]);
    });
  });
};

/** D6 and R5 on delete: 204 resolves, 404 is ignored, any other error fails with its status. */
export const itDeletesThroughGraph = (
  graph: () => GraphStub,
  remove: () => Promise<void>,
  url: string,
) => {
  it('sends DELETE for the Intune object and resolves on 204', async () => {
    graph().fetch.resolves(graphReply(204));

    await remove();

    expect(graph().fetch.callCount).to.equal(1);
    const sent = sentRequest(graph().fetch);
    expect(sent.method).to.equal('DELETE');
    expect(sent.url).to.equal(url);
    expect(sent.authorization).to.equal(`Bearer ${TOKEN}`);
  });

  it('resolves when Graph answers 404 (already gone)', async () => {
    graph().fetch.resolves(graphError(404, 'Resource not found'));

    await remove();
  });

  itFailsOnGraphError(graph, remove);
};

/** R5: a Graph error (here 403) fails the operation with Graph's status and message. */
export const itFailsOnGraphError = (
  graph: () => GraphStub,
  run: () => Promise<unknown>,
) => {
  it('fails with Graph status and message, without the token', async () => {
    graph().fetch.resolves(
      graphError(403, 'Insufficient privileges to complete the operation.'),
    );

    const err = await rejectionOf(run());

    expect(err.statusCode).to.equal(403);
    expect(err.message).to.contain(
      'Insufficient privileges to complete the operation.',
    );
    expect(err.message).to.not.contain(TOKEN);
  });
};

/**
 * Scenario "The Graph token never reaches Pulumi state" (R4, D7), as it applies to the
 * resources in this phase: Given an Intune object is created and updated through the
 * provider, Then the token is in none of its outputs and not on the provider instance.
 */
export const itNeverStoresTheToken = (
  graph: () => GraphStub,
  provider: () => any,
  {
    declared,
    created,
    id,
    change,
  }: { declared: object; created: object; id: string; change: object },
) => {
  it('Scenario: The Graph token never reaches Pulumi state', async () => {
    graph().fetch.onFirstCall().resolves(graphReply(201, created));
    graph().fetch.onSecondCall().resolves(graphReply(204));
    const p = provider();

    const results = [
      await p.create(declared),
      await p.update(id, declared, { ...declared, ...change }),
    ];

    expect(graph().getToken.called).to.equal(true);
    expect(JSON.stringify(results)).to.not.contain(TOKEN);
    expect(JSON.stringify(p)).to.not.contain(TOKEN);
    for (const value of Object.values(p))
      expect(String(value)).to.not.contain(TOKEN);
  });
};

type Diff = (olds: any, news: any) => Promise<pulumi.dynamic.DiffResult>;

/** `diff`: each changed input reports exactly its expected replace keys; no change reports none (D4). */
export const itDiffs = (
  diff: Diff,
  declared: object,
  cases: { input: string; change: object; replaces: string[] }[],
) => {
  for (const { input, change, replaces } of cases) {
    it(`${replaces.length ? 'replaces' : 'updates in place'} when ${input} changes`, async () => {
      const result = await diff(declared, { ...declared, ...change });

      expect(result.changes).to.equal(true);
      expect(result.replaces ?? []).to.deep.equal(replaces);
    });
  }

  it('reports no change when nothing changed', async () => {
    const result = await diff(declared, { ...declared });

    expect(result.changes).to.equal(false);
    expect(result.replaces ?? []).to.deep.equal([]);
  });
};

/** R5 on both write paths. */
export const itFailsOnCreateAndUpdate = (
  graph: () => GraphStub,
  create: () => Promise<unknown>,
  update: () => Promise<unknown>,
) => {
  describe('Graph errors (R5)', () => {
    describe('on create', () => itFailsOnGraphError(graph, create));
    describe('on update', () => itFailsOnGraphError(graph, update));
  });
};
