import * as pulumi from '@pulumi/pulumi';
import { BaseOptions, BaseProvider, BaseResource } from './BaseProvider';

/**
 * Who reviews each member:
 * - `groupOwners` — the owners of the reviewed group.
 * - `managers` — each member's manager.
 * - `self` — each member reviews themselves.
 * - `principals` — the users in `reviewerUserIds` and the members of the groups in `reviewerGroupIds`.
 */
export type AccessReviewReviewerType =
  'groupOwners' | 'managers' | 'self' | 'principals';

/** How often the review repeats. */
export type AccessReviewFrequency =
  'weekly' | 'monthly' | 'quarterly' | 'semiAnnually' | 'annually';

/** The decision taken for a member no reviewer answered for. */
export type AccessReviewDefaultDecision =
  'none' | 'approve' | 'deny' | 'recommendation';

/** One recurring Entra ID access review of one group's direct user members. */
export interface AccessReviewInputs {
  /** Name shown to reviewers and admins. */
  displayName: string;
  descriptionForAdmins?: string;
  /** Shown in the review email; at most 256 characters. */
  descriptionForReviewers?: string;
  /** Object id of the reviewed group. Changing it replaces the review. */
  groupId: string;
  /** Changing it replaces the review. */
  reviewerType: AccessReviewReviewerType;
  /** User object ids; for `principals` only. */
  reviewerUserIds?: string[];
  /** Group object ids, each member of which reviews; for `principals` only. */
  reviewerGroupIds?: string[];
  /** User object ids; at least one fallback id is required for `groupOwners` and `managers`. */
  fallbackReviewerUserIds?: string[];
  /** Group object ids; at least one fallback id is required for `groupOwners` and `managers`. */
  fallbackReviewerGroupIds?: string[];
  frequency: AccessReviewFrequency;
  /** `YYYY-MM-DD`; the first cycle starts on it. */
  startDate: string;
  /** 1 or more; absent means no end. */
  occurrences?: number;
  /** 1 to one day less than the cycle length; default 14, or 6 for `weekly`. */
  durationInDays?: number;
  /** Default `true`. */
  justificationRequired?: boolean;
  /** Default `true`. */
  recommendationsEnabled?: boolean;
  /** 1 or more; default 30. */
  recommendationLookBackDays?: number;
  /** Default `true`. */
  mailNotificationsEnabled?: boolean;
  /** Default `true`. */
  reminderNotificationsEnabled?: boolean;
  /** Default `none`. */
  defaultDecision?: AccessReviewDefaultDecision;
  /** Default `false`. */
  autoApplyDecisions?: boolean;
}

type AccessReviewOutputs = AccessReviewInputs;

const notImplemented = () => new Error('Not implemented: DRK-2986 Build');

/** @internal */
export class AccessReviewResourceProvider implements BaseProvider<
  AccessReviewInputs,
  AccessReviewOutputs
> {
  constructor(private readonly name: string) {}

  async check(
    _olds: AccessReviewInputs,
    _news: AccessReviewInputs,
  ): Promise<pulumi.dynamic.CheckResult> {
    throw notImplemented();
  }

  async diff(
    _id: string,
    _olds: AccessReviewOutputs,
    _news: AccessReviewInputs,
  ): Promise<pulumi.dynamic.DiffResult> {
    throw notImplemented();
  }

  async create(
    _props: AccessReviewInputs,
  ): Promise<pulumi.dynamic.CreateResult<AccessReviewOutputs>> {
    throw notImplemented();
  }

  async update(
    _id: string,
    _olds: AccessReviewOutputs,
    _news: AccessReviewInputs,
  ): Promise<pulumi.dynamic.UpdateResult<AccessReviewOutputs>> {
    throw notImplemented();
  }

  async delete(_id: string, _props: AccessReviewOutputs): Promise<void> {
    throw notImplemented();
  }
}

/** A recurring Entra ID access review of one group, managed through Microsoft Graph; its `id` is the Graph id. */
export class AccessReviewResource extends BaseResource<
  AccessReviewInputs,
  AccessReviewOutputs
> {
  declare readonly displayName: pulumi.Output<string>;
  declare readonly descriptionForAdmins: pulumi.Output<string | undefined>;
  declare readonly descriptionForReviewers: pulumi.Output<string | undefined>;
  declare readonly groupId: pulumi.Output<string>;
  declare readonly reviewerType: pulumi.Output<AccessReviewReviewerType>;
  declare readonly reviewerUserIds: pulumi.Output<string[] | undefined>;
  declare readonly reviewerGroupIds: pulumi.Output<string[] | undefined>;
  declare readonly fallbackReviewerUserIds: pulumi.Output<string[] | undefined>;
  declare readonly fallbackReviewerGroupIds: pulumi.Output<
    string[] | undefined
  >;
  declare readonly frequency: pulumi.Output<AccessReviewFrequency>;
  declare readonly startDate: pulumi.Output<string>;
  declare readonly occurrences: pulumi.Output<number | undefined>;
  declare readonly durationInDays: pulumi.Output<number>;
  declare readonly justificationRequired: pulumi.Output<boolean>;
  declare readonly recommendationsEnabled: pulumi.Output<boolean>;
  declare readonly recommendationLookBackDays: pulumi.Output<number>;
  declare readonly mailNotificationsEnabled: pulumi.Output<boolean>;
  declare readonly reminderNotificationsEnabled: pulumi.Output<boolean>;
  declare readonly defaultDecision: pulumi.Output<AccessReviewDefaultDecision>;
  declare readonly autoApplyDecisions: pulumi.Output<boolean>;

  constructor(
    name: string,
    args: BaseOptions<AccessReviewInputs>,
    opts?: pulumi.CustomResourceOptions,
  ) {
    super(
      new AccessReviewResourceProvider(name),
      `csp:AccessReviews:${name}`,
      args,
      opts,
    );
  }
}
