import { expect } from 'chai';
import sinon from 'sinon';
import { IntuneRoleAssignmentResourceProvider } from '../src';
import {
  GRAPH_V1,
  GraphStub,
  TOKEN,
  failedProperties,
  graphReply,
  itDeletesThroughGraph,
  itDiffs,
  itFailsOnCreateAndUpdate,
  itNeverStoresTheToken,
  itRequiresList,
  itValidatesNameAndDescription,
  sentRequest,
  stubGraph,
} from './graphHarness';

// DRK-2827 — scenario outline "Intune resources are managed through Microsoft Graph",
// rows "role assignment", plus spec §6 rules R1–R5 and input domain D1–D4, D6, D7.

const ROLE_ASSIGNMENTS = `${GRAPH_V1}/deviceManagement/roleAssignments`;
const ADMIN_GROUP = '11111111-1111-1111-1111-111111111111';
const SCOPE_GROUP = '22222222-2222-2222-2222-222222222222';
const OTHER_SCOPE_GROUP = '33333333-3333-3333-3333-333333333333';

const declared = {
  displayName: 'custom-test-role',
  description: 'Assignment created by the acceptance tests',
  roleDefinitionId: 'rd-1',
  members: [ADMIN_GROUP],
  resourceScopes: [SCOPE_GROUP],
};

describe('IntuneRoleAssignmentResource', () => {
  let graph: GraphStub;

  beforeEach(() => {
    graph = stubGraph();
  });

  afterEach(() => sinon.restore());

  const provider = () =>
    new IntuneRoleAssignmentResourceProvider('custom-test-role');

  describe('Scenario Outline: Intune resources are managed through Microsoft Graph', () => {
    it('role assignment | create | create → POST deviceManagement/roleAssignments', async () => {
      graph.fetch.resolves(graphReply(201, { id: 'ra-1', ...declared }));

      const result = await provider().create(declared);

      expect(graph.fetch.callCount).to.equal(1);
      const sent = sentRequest(graph.fetch);
      expect(sent.method).to.equal('POST');
      expect(sent.url).to.equal(ROLE_ASSIGNMENTS);
      expect(sent.authorization).to.equal(`Bearer ${TOKEN}`);
      expect(sent.body.displayName).to.equal('custom-test-role');
      expect(sent.body.description).to.equal(
        'Assignment created by the acceptance tests',
      );
      expect(sent.body.members).to.deep.equal([ADMIN_GROUP]);
      expect(sent.body.resourceScopes).to.deep.equal([SCOPE_GROUP]);
      // Either OData key form binds the role definition rd-1.
      expect(sent.body['roleDefinition@odata.bind']).to.match(
        /^https:\/\/graph\.microsoft\.com\/v1\.0\/deviceManagement\/roleDefinitions(\/rd-1|\('rd-1'\))$/,
      );
      expect(result.id).to.equal('ra-1');
      expect(result.outs).to.deep.include(declared);
    });

    it('role assignment | change its scope | update → PATCH deviceManagement/roleAssignments/{id}', async () => {
      graph.fetch.resolves(graphReply(204));
      const rescoped = { ...declared, resourceScopes: [OTHER_SCOPE_GROUP] };

      const result = await provider().update('ra-1', declared, rescoped);

      expect(graph.fetch.callCount).to.equal(1);
      const sent = sentRequest(graph.fetch);
      expect(sent.method).to.equal('PATCH');
      expect(sent.url).to.equal(`${ROLE_ASSIGNMENTS}/ra-1`);
      expect(sent.authorization).to.equal(`Bearer ${TOKEN}`);
      expect(sent.body.resourceScopes).to.deep.equal([OTHER_SCOPE_GROUP]);
      expect(result.outs).to.deep.include(rescoped);
    });

    describe('role assignment | remove | delete → DELETE deviceManagement/roleAssignments/{id}', () => {
      itDeletesThroughGraph(
        () => graph,
        () => provider().delete('ra-1', declared),
        `${ROLE_ASSIGNMENTS}/ra-1`,
      );
    });
  });

  itNeverStoresTheToken(() => graph, provider, {
    declared,
    created: { id: 'ra-1', ...declared },
    id: 'ra-1',
    change: { resourceScopes: [OTHER_SCOPE_GROUP] },
  });

  describe('check', () => {
    const check = (news: any) => provider().check({} as any, news);

    itValidatesNameAndDescription(check, declared);
    itRequiresList(check, declared, 'members');
    itRequiresList(check, declared, 'resourceScopes');

    describe('roleDefinitionId is required (R3)', () => {
      it('rejects an absent roleDefinitionId naming it', async () => {
        const { roleDefinitionId: _omitted, ...news } = declared;
        const result = await check(news);
        expect(failedProperties(result)).to.deep.equal(['roleDefinitionId']);
      });

      it('rejects an empty roleDefinitionId naming it', async () => {
        const result = await check({ ...declared, roleDefinitionId: '' });
        expect(failedProperties(result)).to.deep.equal(['roleDefinitionId']);
      });
    });
  });

  describe('diff (D4)', () => {
    itDiffs((olds, news) => provider().diff('ra-1', olds, news), declared, [
      {
        input: 'roleDefinitionId',
        change: { roleDefinitionId: 'rd-2' },
        replaces: ['roleDefinitionId'],
      },
      {
        input: 'resourceScopes',
        change: { resourceScopes: [OTHER_SCOPE_GROUP] },
        replaces: [],
      },
      {
        input: 'displayName',
        change: { displayName: 'custom-test-role-renamed' },
        replaces: [],
      },
    ]);
  });

  itFailsOnCreateAndUpdate(
    () => graph,
    () => provider().create(declared),
    () =>
      provider().update('ra-1', declared, {
        ...declared,
        displayName: 'custom-x',
      }),
  );
});
