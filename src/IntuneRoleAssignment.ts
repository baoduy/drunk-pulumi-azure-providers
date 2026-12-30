import * as pulumi from '@pulumi/pulumi';
import { BaseOptions, BaseProvider, BaseResource } from './BaseProvider';
import { diffProps, ignoreNotFound } from './AzBase/Helpers';
import { graphCreate, graphRequest, intuneRoleFailures } from './AzBase/Graph';

interface IntuneRoleAssignmentInputs {
  /** Must start with `custom-`; at most 128 characters. */
  displayName: string;
  /** At most 1024 characters. */
  description?: string;
  /** A custom or built-in Intune role definition id. Changing it replaces the assignment. */
  roleDefinitionId: string;
  /** Entra admin group ids that receive the role. */
  members: string[];
  /** Entra group ids the role applies to. */
  resourceScopes: string[];
}

type IntuneRoleAssignmentOutputs = IntuneRoleAssignmentInputs;

const ROLE_ASSIGNMENTS = 'deviceManagement/roleAssignments';

/** The Graph `deviceAndAppManagementRoleAssignment` fields an update may change (not the role definition). */
const toGraph = ({
  displayName,
  description,
  members,
  resourceScopes,
}: IntuneRoleAssignmentInputs) => ({
  displayName,
  description: description ?? '',
  members,
  resourceScopes,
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
    const failures = intuneRoleFailures(news, ['members', 'resourceScopes']);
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
    const id = await graphCreate(ROLE_ASSIGNMENTS, {
      ...toGraph(props),
      'roleDefinition@odata.bind': `https://graph.microsoft.com/v1.0/deviceManagement/roleDefinitions/${props.roleDefinitionId}`,
    });
    return { id, outs: props };
  }

  async update(
    id: string,
    _olds: IntuneRoleAssignmentOutputs,
    news: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.UpdateResult<IntuneRoleAssignmentOutputs>> {
    await graphRequest('PATCH', `${ROLE_ASSIGNMENTS}/${id}`, toGraph(news));
    return { outs: news };
  }

  async delete(id: string, _props: IntuneRoleAssignmentOutputs): Promise<void> {
    await graphRequest('DELETE', `${ROLE_ASSIGNMENTS}/${id}`).catch(
      ignoreNotFound,
    );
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
  declare readonly resourceScopes: pulumi.Output<string[]>;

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
