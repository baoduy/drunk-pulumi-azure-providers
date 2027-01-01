import * as pulumi from '@pulumi/pulumi';
import { expect } from 'chai';
import sinon from 'sinon';
import { IntuneRoleAssignmentResourceProvider } from '../src';
import {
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
// DRK-2961 moved role assignments to Microsoft Graph beta (spec §3b): URLs below are beta.

const GRAPH_BETA = 'https://graph.microsoft.com/beta';
const ROLE_ASSIGNMENTS = `${GRAPH_BETA}/deviceManagement/roleAssignments`;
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
        /^https:\/\/graph\.microsoft\.com\/beta\/deviceManagement\/roleDefinitions(\/rd-1|\('rd-1'\))$/,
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

  // DRK-2961 — spec rev 5 §5 "Feature: Tenant-wide scope for Intune role assignments",
  // its spec-gate notes, and brief rules R1–R6 / input domain D1–D14. Group ids stand in
  // for the spec's named groups; role ids for its named roles.
  describe('Feature: Tenant-wide scope for Intune role assignments', () => {
    const ROL_INFRA_MDM_ENGINEER = '44444444-4444-4444-4444-444444444444';
    const SG_ALL_STAFF = '55555555-5555-5555-5555-555555555555';
    const SG_INTUNE_DEVICES = '66666666-6666-6666-6666-666666666666';
    const POLICY_AND_PROFILE_MANAGER = 'rd-policy-and-profile-manager';
    const APPLICATION_MANAGER = 'rd-application-manager';
    const POLICY_AND_PROFILE_MANAGER_BIND = `${GRAPH_BETA}/deviceManagement/roleDefinitions/rd-policy-and-profile-manager`;

    const TENANT_WIDE = { scopeType: 'allDevicesAndLicensedUsers' };

    /** An assignment for "ROL INFRA MDM-ENGINEER" with the given scope inputs. */
    const assignment = (
      displayName: string,
      scope: object,
      roleDefinitionId = POLICY_AND_PROFILE_MANAGER,
    ) => ({
      displayName,
      roleDefinitionId,
      members: [ROL_INFRA_MDM_ENGINEER],
      ...scope,
    });

    const check = (news: any) => provider().check({} as any, news);
    const diff = (olds: any, news: any) => provider().diff('ra-1', olds, news);

    /** "When the stack deploys" a new assignment: preview `check`, then `create` with its inputs. */
    const deployNew = async (news: object) => {
      graph.fetch.resolves(graphReply(201, { id: 'ra-1' }));
      const checked = await check(news);
      const created = await provider().create(checked.inputs as any);
      return { checked, created, sent: sentRequest(graph.fetch) };
    };

    it('Scenario: A tenant-wide assignment covers all devices and licensed users', async () => {
      const news = assignment(
        'custom-mdm-policy-and-profile-manager',
        TENANT_WIDE,
      );

      const { checked, created, sent } = await deployNew(news);

      expect(failedProperties(checked)).to.deep.equal([]);
      expect(checked.inputs).to.deep.equal(news); // R5: no default written into state
      expect(graph.fetch.callCount).to.equal(1);
      expect(sent.method).to.equal('POST');
      expect(sent.url).to.equal(
        'https://graph.microsoft.com/beta/deviceManagement/roleAssignments',
      );
      expect(sent.body).to.deep.equal({
        displayName: 'custom-mdm-policy-and-profile-manager',
        description: '',
        members: [ROL_INFRA_MDM_ENGINEER],
        scopeType: 'allDevicesAndLicensedUsers',
        resourceScopes: [],
        'roleDefinition@odata.bind': POLICY_AND_PROFILE_MANAGER_BIND,
      });
      expect(created.id).to.equal('ra-1');
    });

    it('Scenario: An assignment without a scope type keeps its scope groups', async () => {
      const news = assignment('custom-mdm-help-desk-operator', {
        resourceScopes: [SG_ALL_STAFF],
      });

      const { checked, sent } = await deployNew(news);

      expect(failedProperties(checked)).to.deep.equal([]);
      expect(checked.inputs).to.deep.equal(news); // R5: no scopeType written into state
      expect(sent.url).to.equal(
        'https://graph.microsoft.com/beta/deviceManagement/roleAssignments',
      );
      expect(sent.body).to.deep.equal({
        displayName: 'custom-mdm-help-desk-operator',
        description: '',
        members: [ROL_INFRA_MDM_ENGINEER],
        scopeType: 'resourceScope',
        resourceScopes: [SG_ALL_STAFF],
        'roleDefinition@odata.bind': POLICY_AND_PROFILE_MANAGER_BIND,
      });
    });

    it('Scenario: Tenant-wide scope with scope groups is refused', async () => {
      const result = await check(
        assignment('custom-mdm-application-manager', {
          ...TENANT_WIDE,
          resourceScopes: [SG_INTUNE_DEVICES],
        }),
      );

      expect(failedProperties(result)).to.deep.equal(['scopeType']);
    });

    describe('Scenario Outline: Group scope with no scope group is refused', () => {
      for (const { how, list, scope } of [
        {
          how: 'by name',
          list: 'empty',
          scope: { scopeType: 'resourceScope', resourceScopes: [] },
        },
        { how: 'by leaving it out', list: 'missing', scope: {} },
      ]) {
        it(`${how} | ${list}`, async () => {
          const result = await check(
            assignment('custom-mdm-help-desk-operator', scope),
          );

          expect(failedProperties(result)).to.deep.equal(['resourceScopes']);
        });
      }
    });

    describe('Scenario Outline: An existing assignment switches scope in one deploy', () => {
      const GROUPS = { resourceScopes: [SG_INTUNE_DEVICES] };
      for (const { before, after, olds, news, scopeSent } of [
        {
          before: 'the scope group "SG Intune Devices"',
          after: 'the tenant-wide scope',
          olds: GROUPS,
          news: TENANT_WIDE,
          scopeSent: {
            scopeType: 'allDevicesAndLicensedUsers',
            resourceScopes: [],
          },
        },
        {
          before: 'the tenant-wide scope',
          after: 'the scope group "SG Intune Devices"',
          olds: TENANT_WIDE,
          news: GROUPS,
          scopeSent: {
            scopeType: 'resourceScope',
            resourceScopes: [SG_INTUNE_DEVICES],
          },
        },
      ]) {
        it(`${before} | ${after}`, async () => {
          graph.fetch.resolves(graphReply(204));
          const deployed = assignment(
            'custom-mdm-endpoint-security-manager',
            olds,
          );
          const wanted = assignment(
            'custom-mdm-endpoint-security-manager',
            news,
          );

          const checked = await check(wanted);
          const preview = await diff(deployed, checked.inputs);
          const updated = await provider().update(
            'ra-1',
            deployed,
            checked.inputs as any,
          );

          expect(failedProperties(checked)).to.deep.equal([]);
          expect(preview.changes).to.equal(true);
          expect(preview.replaces ?? []).to.deep.equal([]); // role kept: no replace
          expect(graph.fetch.callCount).to.equal(1); // one deploy, one PATCH
          const sent = sentRequest(graph.fetch);
          expect(sent.method).to.equal('PATCH');
          expect(sent.url).to.equal(
            'https://graph.microsoft.com/beta/deviceManagement/roleAssignments/ra-1',
          );
          expect(sent.body).to.deep.equal({
            displayName: 'custom-mdm-endpoint-security-manager',
            description: '',
            members: [ROL_INFRA_MDM_ENGINEER],
            ...scopeSent,
          });
          expect(updated.outs).to.deep.equal(wanted);
        });
      }
    });

    it('Scenario: An unchanged assignment from before this change shows no difference', async () => {
      // Pre-change state: exactly the inputs, with no scopeType key (R5, D13).
      const deployed = assignment('custom-mdm-help-desk-operator', {
        resourceScopes: [SG_ALL_STAFF],
      });

      const checked = await check({ ...deployed });
      const preview = await diff(deployed, checked.inputs);

      expect(failedProperties(checked)).to.deep.equal([]);
      expect(preview.changes).to.equal(false);
      expect(preview.replaces ?? []).to.deep.equal([]);
    });

    it('Scenario: Changing the role still replaces the assignment', async () => {
      const scope = { resourceScopes: [SG_INTUNE_DEVICES] };
      const deployed = assignment(
        'custom-mdm-application-manager',
        scope,
        APPLICATION_MANAGER,
      );
      const wanted = assignment(
        'custom-mdm-application-manager',
        scope,
        POLICY_AND_PROFILE_MANAGER,
      );

      const preview = await diff(deployed, wanted);

      expect(preview.changes).to.equal(true);
      expect(preview.replaces).to.deep.equal(['roleDefinitionId']);
    });

    describe('spec-gate: any scope type other than the 2 allowed is refused naming scopeType (R1, D7)', () => {
      for (const scopeType of [
        'allDevices',
        'allLicensedUsers',
        '',
        'AllDevicesAndLicensedUsers',
        'foo',
      ]) {
        it(`rejects scopeType "${scopeType}" naming scopeType only`, async () => {
          const result = await check(
            assignment('custom-mdm-help-desk-operator', { scopeType }),
          );

          expect(failedProperties(result)).to.deep.equal(['scopeType']);
        });
      }
    });

    it('spec-gate: an empty scope group list with no scope type is refused naming resourceScopes (R3, D1)', async () => {
      const result = await check(
        assignment('custom-mdm-help-desk-operator', { resourceScopes: [] }),
      );

      expect(failedProperties(result)).to.deep.equal(['resourceScopes']);
    });

    describe('input domain', () => {
      it('D3: scopeType "resourceScope" with no scope group list is refused naming resourceScopes', async () => {
        const result = await check(
          assignment('custom-mdm-help-desk-operator', {
            scopeType: 'resourceScope',
          }),
        );

        expect(failedProperties(result)).to.deep.equal(['resourceScopes']);
      });

      it('D5: tenant-wide with an empty scope group list passes', async () => {
        const result = await check(
          assignment('custom-mdm-policy-and-profile-manager', {
            ...TENANT_WIDE,
            resourceScopes: [],
          }),
        );

        expect(failedProperties(result)).to.deep.equal([]);
      });

      it('D8 (R4): an unknown scopeType at preview skips every scope rule', async () => {
        const result = await check(
          assignment('custom-mdm-help-desk-operator', {
            scopeType: pulumi.runtime.unknownValue,
          }),
        );

        expect(failedProperties(result)).to.deep.equal([]);
      });

      it('D9: an unknown resourceScopes with the tenant-wide scope passes', async () => {
        const result = await check(
          assignment('custom-mdm-policy-and-profile-manager', {
            ...TENANT_WIDE,
            resourceScopes: pulumi.runtime.unknownValue,
          }),
        );

        expect(failedProperties(result)).to.deep.equal([]);
      });

      it('§9 Q1: an explicit "resourceScope" over pre-change state updates in place', async () => {
        const scope = { resourceScopes: [SG_ALL_STAFF] };
        const deployed = assignment('custom-mdm-help-desk-operator', scope);
        const wanted = assignment('custom-mdm-help-desk-operator', {
          ...scope,
          scopeType: 'resourceScope',
        });

        const preview = await diff(deployed, wanted);

        expect(preview.changes).to.equal(true);
        expect(preview.replaces ?? []).to.deep.equal([]);
      });
    });
  });
});
