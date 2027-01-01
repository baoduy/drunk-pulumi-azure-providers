import * as pulumi from '@pulumi/pulumi';
import { BaseOptions, BaseProvider, BaseResource } from './BaseProvider';
import { diffProps, ignoreNotFound } from './AzBase/Helpers';
import { graphCreate, graphRequest, intuneRoleFailures } from './AzBase/Graph';

/**
 * What an Intune role assignment covers (Graph `scopeType`):
 * - `resourceScope` — only the Entra groups listed in `resourceScopes`.
 * - `allDevicesAndLicensedUsers` — every device and licensed user in the tenant; takes no `resourceScopes`.
 */
export type IntuneRoleScopeType =
  'resourceScope' | 'allDevicesAndLicensedUsers';

interface IntuneRoleAssignmentInputs {
  /** Must start with `custom-`; at most 128 characters. */
  displayName: string;
  /** At most 1024 characters. */
  description?: string;
  /** A custom or built-in Intune role definition id. Changing it replaces the assignment. */
  roleDefinitionId: string;
  /** Entra admin group ids that receive the role. */
  members: string[];
  /** What the role covers; leave it out for `resourceScope` (scope groups). */
  scopeType?: IntuneRoleScopeType;
  /**
   * Entra group ids the role applies to. Required, non-empty, when `scopeType` is absent or
   * `resourceScope`; must be absent or empty for `allDevicesAndLicensedUsers`.
   */
  resourceScopes?: string[];
}

type IntuneRoleAssignmentOutputs = IntuneRoleAssignmentInputs;

const ROLE_ASSIGNMENTS = 'deviceManagement/roleAssignments';
/** Graph v1.0 has no `scopeType` on role assignments, so they use beta. */
const GRAPH_VERSION = 'beta';

/** The Graph `deviceAndAppManagementRoleAssignment` fields an update may change (not the role definition). */
const toGraph = ({
  displayName,
  description,
  members,
  scopeType = 'resourceScope',
  resourceScopes,
}: IntuneRoleAssignmentInputs) => ({
  displayName,
  description: description ?? '',
  members,
  scopeType,
  resourceScopes: scopeType === 'resourceScope' ? resourceScopes : [],
});

/** @internal */
export class IntuneRoleAssignmentResourceProvider implements BaseProvider<
  IntuneRoleAssignmentInputs,
  IntuneRoleAssignmentOutputs
> {
  constructor(private readonly name: string) {}

  async check(
    _olds: IntuneRoleAssignmentInputs,
    news: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.CheckResult> {
    // Plain `unknown`: inputs arrive untyped, and at preview may be Pulumi's unknown placeholder.
    const scopeType: unknown = news.scopeType;
    const resourceScopes: unknown = news.resourceScopes;
    const byGroups = scopeType === undefined || scopeType === 'resourceScope';
    const failures = intuneRoleFailures(
      news,
      byGroups ? ['members', 'resourceScopes'] : ['members'],
    );
    if (!byGroups && scopeType !== pulumi.runtime.unknownValue) {
      if (scopeType !== 'allDevicesAndLicensedUsers')
        failures.push({
          property: 'scopeType',
          reason:
            'scopeType must be "resourceScope" or "allDevicesAndLicensedUsers"',
        });
      else if (Array.isArray(resourceScopes) && resourceScopes.length > 0)
        failures.push({
          property: 'scopeType',
          reason:
            'scopeType "allDevicesAndLicensedUsers" takes no resourceScopes',
        });
    }
    if (!news.roleDefinitionId)
      failures.push({
        property: 'roleDefinitionId',
        reason: 'roleDefinitionId is required',
      });
    return { inputs: news, failures };
  }

  /** A new role definition replaces the assignment; every other input updates in place. */
  async diff(
    _id: string,
    olds: IntuneRoleAssignmentOutputs,
    news: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.DiffResult> {
    return diffProps(olds, news, { replaceKeys: ['roleDefinitionId'] });
  }

  async create(
    props: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.CreateResult<IntuneRoleAssignmentOutputs>> {
    const id = await graphCreate(
      ROLE_ASSIGNMENTS,
      {
        ...toGraph(props),
        'roleDefinition@odata.bind': `https://graph.microsoft.com/${GRAPH_VERSION}/deviceManagement/roleDefinitions/${props.roleDefinitionId}`,
      },
      GRAPH_VERSION,
    );
    return { id, outs: props };
  }

  async update(
    id: string,
    _olds: IntuneRoleAssignmentOutputs,
    news: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.UpdateResult<IntuneRoleAssignmentOutputs>> {
    await graphRequest(
      'PATCH',
      `${ROLE_ASSIGNMENTS}/${id}`,
      toGraph(news),
      GRAPH_VERSION,
    );
    return { outs: news };
  }

  async delete(id: string, _props: IntuneRoleAssignmentOutputs): Promise<void> {
    await graphRequest(
      'DELETE',
      `${ROLE_ASSIGNMENTS}/${id}`,
      undefined,
      GRAPH_VERSION,
    ).catch(ignoreNotFound);
  }
}

/** An Intune role assignment managed through Microsoft Graph; its `id` is the Graph id. */
export class IntuneRoleAssignmentResource extends BaseResource<
  IntuneRoleAssignmentInputs,
  IntuneRoleAssignmentOutputs
> {
  declare readonly displayName: pulumi.Output<string>;
  declare readonly description: pulumi.Output<string | undefined>;
  declare readonly roleDefinitionId: pulumi.Output<string>;
  declare readonly members: pulumi.Output<string[]>;
  declare readonly scopeType: pulumi.Output<IntuneRoleScopeType | undefined>;
  declare readonly resourceScopes: pulumi.Output<string[] | undefined>;

  constructor(
    name: string,
    args: BaseOptions<IntuneRoleAssignmentInputs>,
    opts?: pulumi.CustomResourceOptions,
  ) {
    super(
      new IntuneRoleAssignmentResourceProvider(name),
      `csp:IntuneRoleAssignments:${name}`,
      args,
      opts,
    );
  }
}
