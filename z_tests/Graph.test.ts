import { expect } from 'chai';
import sinon from 'sinon';
import { graphRequest } from '../src/AzBase/Graph';
import {
  GRAPH_SCOPE,
  GRAPH_V1,
  GraphStub,
  TOKEN,
  graphError,
  graphReply,
  rejectionOf,
  sentRequest,
  stubGraph,
} from './graphHarness';

// DRK-2827 §3 row 1 / input domain D5: the one HTTP seam both Intune resources use.

describe('graphRequest (Microsoft Graph v1.0)', () => {
  let graph: GraphStub;

  beforeEach(() => {
    graph = stubGraph();
  });

  afterEach(() => sinon.restore());

  it('sends the request to Graph v1.0 with a bearer token for the Graph scope', async () => {
    graph.fetch.resolves(graphReply(200, { id: 'rd-1' }));

    await graphRequest('GET', 'deviceManagement/roleDefinitions/rd-1');

    expect(graph.getToken.firstCall.args[0]).to.deep.equal(GRAPH_SCOPE);
    const sent = sentRequest(graph.fetch);
    expect(sent.method).to.equal('GET');
    expect(sent.url).to.equal(
      `${GRAPH_V1}/deviceManagement/roleDefinitions/rd-1`,
    );
    expect(sent.authorization).to.equal(`Bearer ${TOKEN}`);
  });

  it('sends a body as JSON', async () => {
    graph.fetch.resolves(graphReply(201, { id: 'rd-1' }));

    await graphRequest('POST', 'deviceManagement/roleDefinitions', {
      displayName: 'custom-test-role',
    });

    const sent = sentRequest(graph.fetch);
    expect(sent.method).to.equal('POST');
    expect(sent.contentType).to.equal('application/json');
    expect(sent.body).to.deep.equal({ displayName: 'custom-test-role' });
  });

  it('returns the parsed JSON of a 2xx reply with a body', async () => {
    graph.fetch.resolves(
      graphReply(200, { id: 'rd-1', displayName: 'custom-test-role' }),
    );

    const result = await graphRequest(
      'GET',
      'deviceManagement/roleDefinitions/rd-1',
    );

    expect(result).to.deep.equal({
      id: 'rd-1',
      displayName: 'custom-test-role',
    });
  });

  it('returns undefined for 204 No Content', async () => {
    graph.fetch.resolves(graphReply(204));

    const result = await graphRequest(
      'DELETE',
      'deviceManagement/roleDefinitions/rd-1',
    );

    expect(result).to.equal(undefined);
  });

  it('throws an Error with statusCode 404 on 404', async () => {
    graph.fetch.resolves(graphError(404, 'Resource not found'));

    const err = await rejectionOf(
      graphRequest('GET', 'deviceManagement/roleDefinitions/gone'),
    );

    expect(err).to.be.instanceOf(Error);
    expect(err.statusCode).to.equal(404);
  });

  it("throws with Graph's message on 403", async () => {
    graph.fetch.resolves(
      graphError(403, 'Insufficient privileges to complete the operation.'),
    );

    const err = await rejectionOf(
      graphRequest('GET', 'deviceManagement/roleDefinitions'),
    );

    expect(err).to.be.instanceOf(Error);
    expect(err.statusCode).to.equal(403);
    expect(err.message).to.contain(
      'Insufficient privileges to complete the operation.',
    );
  });

  for (const status of [429, 500]) {
    it(`throws with the status on ${status}`, async () => {
      graph.fetch.resolves(graphError(status, `Graph failed with ${status}`));

      const err = await rejectionOf(
        graphRequest('GET', 'deviceManagement/roleDefinitions'),
      );

      expect(err).to.be.instanceOf(Error);
      expect(err.statusCode).to.equal(status);
      expect(err.message).to.contain(String(status));
    });
  }

  it('throws with the status when an error reply has no body', async () => {
    graph.fetch.resolves(graphReply(502));

    const err = await rejectionOf(
      graphRequest('GET', 'deviceManagement/roleDefinitions'),
    );

    expect(err).to.be.instanceOf(Error);
    expect(err.statusCode).to.equal(502);
    expect(err.message).to.contain('502');
  });

  it('propagates a fetch rejection', async () => {
    const failure = new Error('getaddrinfo ENOTFOUND graph.microsoft.com');
    graph.fetch.rejects(failure);

    const err = await rejectionOf(
      graphRequest('GET', 'deviceManagement/roleDefinitions'),
    );

    expect(err).to.equal(failure);
  });

  it('propagates a getToken rejection and sends nothing', async () => {
    const failure = new Error(
      'DefaultAzureCredential failed to retrieve a token',
    );
    graph.getToken.rejects(failure);

    const err = await rejectionOf(
      graphRequest('GET', 'deviceManagement/roleDefinitions'),
    );

    expect(err).to.equal(failure);
    expect(graph.fetch.called).to.equal(false);
  });

  it('gets the token inside each call (never cached by graphRequest)', async () => {
    graph.fetch.callsFake(async () => graphReply(204));

    await graphRequest('DELETE', 'deviceManagement/roleDefinitions/a');
    await graphRequest('DELETE', 'deviceManagement/roleDefinitions/b');

    expect(graph.getToken.callCount).to.equal(2);
  });

  it('keeps the token out of every error message (R4)', async () => {
    graph.fetch.resolves(graphError(401, 'Access token validation failure.'));

    const err = await rejectionOf(
      graphRequest('GET', 'deviceManagement/roleDefinitions'),
    );

    expect(err.statusCode).to.equal(401);
    expect(err.message).to.contain('Access token validation failure.');
    expect(err.message).to.not.contain(TOKEN);
    expect(JSON.stringify(err)).to.not.contain(TOKEN);
  });
});
