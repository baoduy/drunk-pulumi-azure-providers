import * as pulumi from '@pulumi/pulumi';
import { BaseOptions, BaseProvider, BaseResource } from './BaseProvider';

interface IntuneRoleDefinitionInputs {
  /** Must start with `custom-`; at most 128 characters. */
  displayName: string;
  /** At most 1024 characters. */
  description?: string;
  /** Intune permission names granted by the role. */
  allowedResourceActions: string[];
}

type IntuneRoleDefinitionOutputs = IntuneRoleDefinitionInputs;

const notImplemented = () => new Error('Not implemented: DRK-2827 Build');

/** @internal */
export class IntuneRoleDefinitionResourceProvider implements BaseProvider<
  IntuneRoleDefinitionInputs,
  IntuneRoleDefinitionOutputs
> {
  constructor(private readonly name: string) {}

  async check(
    _olds: IntuneRoleDefinitionInputs,
    _news: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.CheckResult> {
    throw notImplemented();
  }

  async diff(
    _id: string,
    _olds: IntuneRoleDefinitionOutputs,
    _news: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.DiffResult> {
    throw notImplemented();
  }

  async create(
    _props: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.CreateResult<IntuneRoleDefinitionOutputs>> {
    throw notImplemented();
  }

  async update(
    _id: string,
    _olds: IntuneRoleDefinitionOutputs,
    _news: IntuneRoleDefinitionInputs,
  ): Promise<pulumi.dynamic.UpdateResult<IntuneRoleDefinitionOutputs>> {
    throw notImplemented();
  }

  async delete(
    _id: string,
    _props: IntuneRoleDefinitionOutputs,
  ): Promise<void> {
    throw notImplemented();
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
