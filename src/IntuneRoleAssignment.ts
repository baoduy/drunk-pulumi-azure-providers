import * as pulumi from '@pulumi/pulumi';
import { BaseOptions, BaseProvider, BaseResource } from './BaseProvider';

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

const notImplemented = () => new Error('Not implemented: DRK-2827 Build');

/** @internal */
export class IntuneRoleAssignmentResourceProvider implements BaseProvider<
  IntuneRoleAssignmentInputs,
  IntuneRoleAssignmentOutputs
> {
  constructor(private readonly name: string) {}

  async check(
    _olds: IntuneRoleAssignmentInputs,
    _news: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.CheckResult> {
    throw notImplemented();
  }

  async diff(
    _id: string,
    _olds: IntuneRoleAssignmentOutputs,
    _news: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.DiffResult> {
    throw notImplemented();
  }

  async create(
    _props: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.CreateResult<IntuneRoleAssignmentOutputs>> {
    throw notImplemented();
  }

  async update(
    _id: string,
    _olds: IntuneRoleAssignmentOutputs,
    _news: IntuneRoleAssignmentInputs,
  ): Promise<pulumi.dynamic.UpdateResult<IntuneRoleAssignmentOutputs>> {
    throw notImplemented();
  }

  async delete(
    _id: string,
    _props: IntuneRoleAssignmentOutputs,
  ): Promise<void> {
    throw notImplemented();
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
