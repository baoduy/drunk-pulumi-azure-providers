import * as pulumi from '@pulumi/pulumi';
import { expect } from 'chai';
import sinon from 'sinon';
import {
  graphCreate,
  graphRequest,
  intuneRoleFailures,
} from '../src/AzBase/Graph';
import {
  IntuneRoleAssignmentResourceProvider,
  IntuneRoleDefinitionResourceProvider,
} from '../src';
import {
  GRAPH_V1,
  GraphStub,
  failedProperties,
  graphReply,
  rejectionOf,
  sentRequest,
  stubGraph,
} from './graphHarness';

// DRK-2827 §3 row 1: Graph seam edges the frozen acceptance tests do not reach.

describe('graphCreate', () => {
  let graph: GraphStub;

  beforeEach(() => {
    graph = stubGraph();
  });

  afterEach(() => sinon.restore());

  it('POSTs the body and returns the id Graph assigned', async () => {
    graph.fetch.resolves(graphReply(201, { id: 'rd-1' }));

    const id = await graphCreate('deviceManagement/roleDefinitions', {
      displayName: 'custom-x',
    });

    expect(id).to.equal('rd-1');
    const sent = sentRequest(graph.fetch);
    expect(sent.method).to.equal('POST');
    expect(sent.url).to.equal(`${GRAPH_V1}/deviceManagement/roleDefinitions`);
    expect(sent.body).to.deep.equal({ displayName: 'custom-x' });
  });

  for (const [reply, label] of [
    [graphReply(201, {}), 'a body without an id'],
    [graphReply(204), 'no body'],
  ] as const) {
    it(`fails when Graph answers the POST with ${label}`, async () => {
      graph.fetch.resolves(reply);

      const err = await rejectionOf(
        graphCreate('deviceManagement/roleDefinitions', {}),
      );

      expect(err.message).to.equal(
        'Graph POST deviceManagement/roleDefinitions returned no id',
      );
    });
  }
});

describe('graphRequest edge replies', () => {
  let graph: GraphStub;

  beforeEach(() => {
    graph = stubGraph();
  });

  afterEach(() => sinon.restore());

  it('fails without calling Graph when the credential returns no token', async () => {
    graph.getToken.resolves(null);

    const err = await rejectionOf(
      graphRequest('GET', 'deviceManagement/roleDefinitions'),
    );

    expect(err.message).to.equal(
      'No Microsoft Graph token for https://graph.microsoft.com/.default',
    );
    expect(graph.fetch.called).to.equal(false);
  });

  for (const [body, label] of [
    ['<html>Bad Gateway</html>', 'a non-JSON body'],
    ['{"error":{"code":"X"}}', 'a Graph error without a message'],
    ['{"error":{"message":{"text":"x"}}}', 'a non-text Graph message'],
    ['null', 'a JSON body without an error object'],
  ] as const) {
    it(`uses the HTTP status text for an error reply with ${label}`, async () => {
      graph.fetch.resolves(
        new Response(body, { status: 502, statusText: 'Bad Gateway' }),
      );

      const err = await rejectionOf(
        graphRequest('GET', 'deviceManagement/roleDefinitions'),
      );

      expect(err.statusCode).to.equal(502);
      expect(err.message).to.equal(
        'Graph GET deviceManagement/roleDefinitions failed with 502: Bad Gateway',
      );
    });
  }
});

describe('graphRequest headers', () => {
  afterEach(() => sinon.restore());

  it('sends no Content-Type when there is no body', async () => {
    const graph = stubGraph();
    graph.fetch.resolves(graphReply(204));

    await graphRequest('DELETE', 'deviceManagement/roleDefinitions/rd-1');

    expect(sentRequest(graph.fetch).contentType).to.equal(null);
  });
});

describe('intuneRoleFailures', () => {
  it('explains each failure', () => {
    const failures = [
      ...intuneRoleFailures(
        { displayName: 'x', description: 'd'.repeat(1025) },
        ['members'],
      ),
      ...intuneRoleFailures({ displayName: 'custom-' + 'a'.repeat(122) }, []),
    ];

    expect(failures).to.deep.equal([
      {
        property: 'displayName',
        reason: 'displayName must start with "custom-"',
      },
      {
        property: 'description',
        reason: 'description must be at most 1024 characters',
      },
      { property: 'members', reason: 'members must list at least one item' },
      {
        property: 'displayName',
        reason: 'displayName must be at most 128 characters',
      },
    ]);
  });

  it('role assignment check explains a missing roleDefinitionId', async () => {
    const result = await new IntuneRoleAssignmentResourceProvider(
      'custom-x',
    ).check({} as never, {
      displayName: 'custom-x',
      roleDefinitionId: '',
      members: ['m'],
      resourceScopes: ['s'],
    });

    expect(result.failures).to.deep.equal([
      { property: 'roleDefinitionId', reason: 'roleDefinitionId is required' },
    ]);
  });

  // DRK-2961 R1/R2: the scopeType failures carry their reason text.
  for (const [scopeType, resourceScopes, reason] of [
    [
      'allDevices',
      undefined,
      'scopeType must be "resourceScope" or "allDevicesAndLicensedUsers"',
    ],
    [
      'allDevicesAndLicensedUsers',
      ['s'],
      'scopeType "allDevicesAndLicensedUsers" takes no resourceScopes',
    ],
  ] as const) {
    it(`role assignment check explains scopeType "${scopeType}" with ${resourceScopes ? 'a scope group' : 'no scope group'}`, async () => {
      const result = await new IntuneRoleAssignmentResourceProvider(
        'custom-x',
      ).check(
        {} as never,
        {
          displayName: 'custom-x',
          roleDefinitionId: 'rd-1',
          members: ['m'],
          scopeType,
          resourceScopes,
        } as never,
      );

      expect(result.failures).to.deep.equal([
        { property: 'scopeType', reason },
      ]);
    });
  }

  it('role assignment check still requires members with the tenant-wide scope', async () => {
    const result = await new IntuneRoleAssignmentResourceProvider(
      'custom-x',
    ).check({} as never, {
      displayName: 'custom-x',
      roleDefinitionId: 'rd-1',
      members: [],
      scopeType: 'allDevicesAndLicensedUsers',
    });

    expect(failedProperties(result)).to.deep.equal(['members']);
  });

  it('names displayName when it is absent', () => {
    const failures = intuneRoleFailures({}, []);

    expect(failures.map((f) => f.property)).to.deep.equal(['displayName']);
  });
});

describe('Intune resources without a description', () => {
  let graph: GraphStub;

  beforeEach(() => {
    graph = stubGraph();
  });

  afterEach(() => sinon.restore());

  it('role definition update sends an empty description so a removed one is cleared', async () => {
    graph.fetch.resolves(graphReply(204));

    await new IntuneRoleDefinitionResourceProvider('custom-x').update(
      'rd-1',
      {
        displayName: 'custom-x',
        description: 'old',
        allowedResourceActions: ['Microsoft.Intune_Organization_Read'],
      },
      {
        displayName: 'custom-x',
        allowedResourceActions: ['Microsoft.Intune_Organization_Read'],
      },
    );

    expect(sentRequest(graph.fetch).body.description).to.equal('');
  });

  it('role assignment update sends an empty description so a removed one is cleared', async () => {
    graph.fetch.resolves(graphReply(204));
    const assignment = {
      displayName: 'custom-x',
      roleDefinitionId: 'rd-1',
      members: ['m'],
      resourceScopes: ['s'],
    };

    await new IntuneRoleAssignmentResourceProvider('custom-x').update(
      'ra-1',
      { ...assignment, description: 'old' },
      assignment,
    );

    expect(sentRequest(graph.fetch).body.description).to.equal('');
  });
});

describe('check at preview, with values Pulumi does not know yet (DRK-2833 rework)', () => {
  const unknown = pulumi.runtime.unknownValue;
  const definition = {
    displayName: 'custom-x',
    allowedResourceActions: ['Microsoft.Intune_Organization_Read'],
  };
  const assignment = {
    displayName: 'custom-x',
    roleDefinitionId: 'rd-1',
    members: ['m'],
    resourceScopes: ['s'],
  };
  const checkDefinition = (news: object) =>
    new IntuneRoleDefinitionResourceProvider('custom-x').check(
      {} as never,
      news as never,
    );
  const checkAssignment = (news: object) =>
    new IntuneRoleAssignmentResourceProvider('custom-x').check(
      {} as never,
      news as never,
    );

  for (const [label, check, valid, field] of [
    ['role definition', checkDefinition, definition, 'displayName'],
    ['role definition', checkDefinition, definition, 'allowedResourceActions'],
    ['role assignment', checkAssignment, assignment, 'displayName'],
    ['role assignment', checkAssignment, assignment, 'members'],
    ['role assignment', checkAssignment, assignment, 'resourceScopes'],
  ] as const) {
    it(`${label} passes an unknown ${field}`, async () => {
      const result = await check({ ...valid, [field]: unknown });

      expect(failedProperties(result)).to.deep.equal([]);
    });
  }

  for (const [label, check, valid, field] of [
    ['role definition', checkDefinition, definition, 'allowedResourceActions'],
    ['role assignment', checkAssignment, assignment, 'members'],
    ['role assignment', checkAssignment, assignment, 'resourceScopes'],
  ] as const) {
    it(`${label} still rejects a non-array ${field} naming it`, async () => {
      const result = await check({ ...valid, [field]: 'x' });

      expect(failedProperties(result)).to.deep.equal([field]);
    });
  }
});
