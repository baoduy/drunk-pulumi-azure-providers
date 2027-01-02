import * as pulumi from '@pulumi/pulumi';
import { expect } from 'chai';
import { IntuneRoleAssignmentResource, VaultSecretResource } from '../src';
import { getCredential } from '../src/AzBase/Helpers';

// DRK-2991 — a dynamic resource built after `getCredential()` has run must finish:
// Pulumi serializes the provider closure, which must not hold the live credential.
// Construction takes well under a second; the bound makes the old hang fail fast.
const CONSTRUCTION_TIMEOUT_MS = 5_000;

const urnOf = (resource: pulumi.Resource): Promise<string> =>
  new Promise((resolve) => resource.urn.apply(resolve));

describe('getCredential (DRK-2991)', () => {
  before(() =>
    pulumi.runtime.setMocks(
      {
        newResource: (args) => ({
          id: `${args.name}-id`,
          state: args.inputs,
        }),
        call: (args) => args.inputs,
      },
      'project',
      'stack',
      false,
    ),
  );

  it('Scenario: The credential is shared in one process', () => {
    const first = getCredential();

    expect(getCredential()).to.equal(first);
  });

  describe('Scenario: A resource built after the credential helper ran finishes', () => {
    beforeEach(() => getCredential());

    it('constructs an IntuneRoleAssignmentResource (Graph)', async function () {
      this.timeout(CONSTRUCTION_TIMEOUT_MS);

      const resource = new IntuneRoleAssignmentResource('repro-assignment', {
        displayName: 'custom-repro',
        roleDefinitionId: 'rd-1',
        members: ['11111111-1111-1111-1111-111111111111'],
        resourceScopes: ['22222222-2222-2222-2222-222222222222'],
      });

      expect(await urnOf(resource)).to.equal(
        'urn:pulumi:stack::project::pulumi-nodejs:dynamic:Resource::csp:IntuneRoleAssignments:repro-assignment',
      );
    });

    it('constructs a VaultSecretResource (Key Vault)', async function () {
      this.timeout(CONSTRUCTION_TIMEOUT_MS);

      const resource = new VaultSecretResource('repro-secret', {
        name: 'repro-secret',
        vaultName: 'kv-repro',
        value: 'repro-value',
      });

      expect(await urnOf(resource)).to.equal(
        'urn:pulumi:stack::project::pulumi-nodejs:dynamic:Resource::csp:VaultSecrets:repro-secret',
      );
    });
  });
});
