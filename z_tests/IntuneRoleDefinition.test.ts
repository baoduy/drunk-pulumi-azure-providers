import { expect } from 'chai';
import sinon from 'sinon';
import { IntuneRoleDefinitionResourceProvider } from '../src';
import {
  GRAPH_V1,
  GraphStub,
  TOKEN,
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
// rows "role definition", plus spec §6 rules R1–R5 and input domain D1–D3, D6, D7.

const ROLE_DEFINITIONS = `${GRAPH_V1}/deviceManagement/roleDefinitions`;

const declared = {
  displayName: 'custom-test-role',
  description: 'Role created by the acceptance tests',
  allowedResourceActions: [
    'Microsoft.Intune_Organization_Read',
    'Microsoft.Intune_ManagedDevices_Read',
  ],
};

describe('IntuneRoleDefinitionResource', () => {
  let graph: GraphStub;

  beforeEach(() => {
    graph = stubGraph();
  });

  afterEach(() => sinon.restore());

  const provider = () =>
    new IntuneRoleDefinitionResourceProvider('custom-test-role');

  describe('Scenario Outline: Intune resources are managed through Microsoft Graph', () => {
    it('role definition | create | create → POST deviceManagement/roleDefinitions', async () => {
      graph.fetch.resolves(
        graphReply(201, { id: 'rd-1', ...declared, isBuiltIn: false }),
      );

      const result = await provider().create(declared);

      expect(graph.fetch.callCount).to.equal(1);
      const sent = sentRequest(graph.fetch);
      expect(sent.method).to.equal('POST');
      expect(sent.url).to.equal(ROLE_DEFINITIONS);
      expect(sent.authorization).to.equal(`Bearer ${TOKEN}`);
      expect(sent.body.displayName).to.equal('custom-test-role');
      expect(sent.body.description).to.equal(
        'Role created by the acceptance tests',
      );
      expect(sent.body.isBuiltIn).to.equal(false);
      expect(
        sent.body.rolePermissions[0].resourceActions[0].allowedResourceActions,
      ).to.deep.equal([
        'Microsoft.Intune_Organization_Read',
        'Microsoft.Intune_ManagedDevices_Read',
      ]);
      expect(result.id).to.equal('rd-1');
      expect(result.outs).to.deep.include(declared);
    });

    it('role definition | change its name | update → PATCH deviceManagement/roleDefinitions/{id}', async () => {
      graph.fetch.resolves(graphReply(204));
      const renamed = { ...declared, displayName: 'custom-test-role-renamed' };

      const result = await provider().update('rd-1', declared, renamed);

      expect(graph.fetch.callCount).to.equal(1);
      const sent = sentRequest(graph.fetch);
      expect(sent.method).to.equal('PATCH');
      expect(sent.url).to.equal(`${ROLE_DEFINITIONS}/rd-1`);
      expect(sent.authorization).to.equal(`Bearer ${TOKEN}`);
      expect(sent.body.displayName).to.equal('custom-test-role-renamed');
      expect(result.outs).to.deep.include(renamed);
    });

    describe('role definition | remove | delete → DELETE deviceManagement/roleDefinitions/{id}', () => {
      itDeletesThroughGraph(
        () => graph,
        () => provider().delete('rd-1', declared),
        `${ROLE_DEFINITIONS}/rd-1`,
      );
    });
  });

  itNeverStoresTheToken(() => graph, provider, {
    declared,
    created: { id: 'rd-1', ...declared, isBuiltIn: false },
    id: 'rd-1',
    change: { displayName: 'custom-test-role-renamed' },
  });

  describe('check', () => {
    const check = (news: any) => provider().check({} as any, news);

    itValidatesNameAndDescription(check, declared);
    itRequiresList(check, declared, 'allowedResourceActions');
  });

  describe('diff', () => {
    itDiffs((olds, news) => provider().diff('rd-1', olds, news), declared, [
      {
        input: 'displayName',
        change: { displayName: 'custom-test-role-renamed' },
        replaces: [],
      },
      {
        input: 'allowedResourceActions',
        change: {
          allowedResourceActions: ['Microsoft.Intune_Organization_Read'],
        },
        replaces: [],
      },
    ]);
  });

  itFailsOnCreateAndUpdate(
    () => graph,
    () => provider().create(declared),
    () =>
      provider().update('rd-1', declared, {
        ...declared,
        displayName: 'custom-x',
      }),
  );
});
