import * as pulumi from '@pulumi/pulumi';
import { BaseOptions, BaseProvider, BaseResource } from './BaseProvider';
import { diffProps, ignoreNotFound } from './AzBase/Helpers';
import { graphCreate, graphRequest, intuneRoleFailures } from './AzBase/Graph';

interface IntuneRoleDefinitionInputs {
  /** Must start with `custom-`; at most 128 characters. */
  displayName: string;
  /** At most 1024 characters. */
  description?: string;
  /** Intune permission names granted by the role. */
  allowedResourceActions: string[];
}

type IntuneRoleDefinitionOutputs = IntuneRoleDefinitionInputs;

const ROLE_DEFINITIONS = 'deviceManagement/roleDefinitions';

/** The Graph `deviceAndAppManagementRoleDefinition` fields the inputs set. */
const toGraph = ({
  displayName,
  description,
  allowedResourceActions,
}: IntuneRoleDefinitionInputs) => ({
  displayName,
  description: description ?? '',
  rolePermissions: [{ resourceActions: [{ allowedResourceActions }] }],
});

/** @internal */
export class IntuneRoleDefinitionResourceProvider implements BaseProvider<
  IntuneRoleDefinitionInputs,
  IntuneRoleDefinitionOutputs
> {
  constructor(private readonly name: string) {}

  async check(
    _olds: IntuneRoleDefinitionInputs,
    news: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.CheckResult> {
    return {
      inputs: news,
      failures: intuneRoleFailures(news, ['allowedResourceActions']),
    };
  }

  async diff(
    _id: string,
    olds: IntuneRoleDefinitionOutputs,
    news: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.DiffResult> {
    return diffProps(olds, news);
  }

  async create(
    props: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.CreateResult<IntuneRoleDefinitionOutputs>> {
    const id = await graphCreate(ROLE_DEFINITIONS, {
      ...toGraph(props),
      isBuiltIn: false,
    });
    return { id, outs: props };
  }

  async update(
    id: string,
    _olds: IntuneRoleDefinitionOutputs,
    news: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.UpdateResult<IntuneRoleDefinitionOutputs>> {
    await graphRequest('PATCH', `${ROLE_DEFINITIONS}/${id}`, toGraph(news));
    return { outs: news };
  }

  async delete(id: string, _props: IntuneRoleDefinitionOutputs): Promise<void> {
    await graphRequest('DELETE', `${ROLE_DEFINITIONS}/${id}`).catch(
      ignoreNotFound,
    );
  }
}

/** An Intune custom role definition managed through Microsoft Graph; its `id` is the Graph id. */
export class IntuneRoleDefinitionResource extends BaseResource<
  IntuneRoleDefinitionInputs,
  IntuneRoleDefinitionOutputs
> {
  declare readonly displayName: pulumi.Output<string>;
  declare readonly description: pulumi.Output<string | undefined>;
  declare readonly allowedResourceActions: pulumi.Output<string[]>;

  constructor(
    name: string,
    args: BaseOptions<IntuneRoleDefinitionInputs>,
    opts?: pulumi.CustomResourceOptions,
  ) {
    super(
      new IntuneRoleDefinitionResourceProvider(name),
      `csp:IntuneRoleDefinitions:${name}`,
      args,
      opts,
    );
  }
}
