import * as pulumi from '@pulumi/pulumi';
import { BaseOptions, BaseProvider, BaseResource } from './BaseProvider';
import { diffProps, ignoreNotFound } from './AzBase/Helpers';
import { graphCreate, graphRequest } from './AzBase/Graph';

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

const DEFINITIONS = 'identityGovernance/accessReviews/definitions';

const REVIEWER_TYPES = ['groupOwners', 'managers', 'self', 'principals'];
const DEFAULT_DECISIONS = ['none', 'approve', 'deny', 'recommendation'];

/** Each frequency's cycle length (the duration must end before the next cycle) and month interval (none: weekly). */
const FREQUENCIES: Record<
  AccessReviewFrequency,
  { cycleDays: number; months?: number }
> = {
  weekly: { cycleDays: 7 },
  monthly: { cycleDays: 28, months: 1 },
  quarterly: { cycleDays: 90, months: 3 },
  semiAnnually: { cycleDays: 180, months: 6 },
  annually: { cycleDays: 365, months: 12 },
};

/** Graph requires `dayOfMonth` on `absoluteMonthly`; it is the day of the `YYYY-MM-DD` start date. */
const patternOf = (frequency: AccessReviewFrequency, startDate: string) => {
  const { months } = FREQUENCIES[frequency];
  return months === undefined
    ? { type: 'weekly', interval: 1 }
    : {
        type: 'absoluteMonthly',
        interval: months,
        dayOfMonth: Number(startDate.slice(8, 10)),
      };
};

/** A Graph access review query; every one carries `queryType: 'MicrosoftGraph'`. */
const query = (path: string, extra: object = {}) => ({
  query: path,
  queryType: 'MicrosoftGraph',
  ...extra,
});

/** Named reviewers: each user, then every member of each group. */
const principals = (userIds: string[] = [], groupIds: string[] = []) => [
  ...userIds.map((id) => query(`/users/${id}`)),
  ...groupIds.map((id) => query(`/groups/${id}/transitiveMembers`)),
];

const reviewersOf = ({
  reviewerType,
  groupId,
  reviewerUserIds,
  reviewerGroupIds,
}: AccessReviewInputs) => {
  switch (reviewerType) {
    case 'groupOwners':
      return [query(`/groups/${groupId}/owners`)];
    case 'managers':
      return [query('./manager', { queryRoot: 'decisions' })];
    case 'principals':
      return principals(reviewerUserIds, reviewerGroupIds);
    default:
      return []; // self-review
  }
};

/** The inputs with every unset rule at its default (R8). */
const withDefaults = (news: AccessReviewInputs): AccessReviewInputs => ({
  ...news,
  durationInDays: news.durationInDays ?? (news.frequency === 'weekly' ? 6 : 14),
  justificationRequired: news.justificationRequired ?? true,
  recommendationsEnabled: news.recommendationsEnabled ?? true,
  recommendationLookBackDays: news.recommendationLookBackDays ?? 30,
  mailNotificationsEnabled: news.mailNotificationsEnabled ?? true,
  reminderNotificationsEnabled: news.reminderNotificationsEnabled ?? true,
  defaultDecision: news.defaultDecision ?? 'none',
  autoApplyDecisions: news.autoApplyDecisions ?? false,
});

/** The Graph `accessReviewScheduleDefinition` for inputs `check` has filled with the defaults. */
const toGraph = (props: AccessReviewInputs) => {
  const { groupId, frequency, startDate, occurrences } = props;
  const decision = props.defaultDecision!;
  return {
    displayName: props.displayName,
    // An absent description is `undefined`, which the JSON body leaves out.
    descriptionForAdmins: props.descriptionForAdmins,
    descriptionForReviewers: props.descriptionForReviewers,
    scope: {
      '@odata.type': '#microsoft.graph.accessReviewQueryScope',
      ...query(`/groups/${groupId}/members/microsoft.graph.user`),
    },
    reviewers: reviewersOf(props),
    fallbackReviewers: principals(
      props.fallbackReviewerUserIds,
      props.fallbackReviewerGroupIds,
    ),
    settings: {
      justificationRequiredOnApproval: props.justificationRequired,
      recommendationsEnabled: props.recommendationsEnabled,
      recommendationLookBackDuration: `P${props.recommendationLookBackDays}D`,
      mailNotificationsEnabled: props.mailNotificationsEnabled,
      reminderNotificationsEnabled: props.reminderNotificationsEnabled,
      defaultDecisionEnabled: decision !== 'none',
      defaultDecision: decision[0].toUpperCase() + decision.slice(1),
      autoApplyDecisionsEnabled: props.autoApplyDecisions,
      instanceDurationInDays: props.durationInDays,
      applyActions: [
        { '@odata.type': '#microsoft.graph.removeAccessApplyAction' },
      ],
      recurrence: {
        pattern: patternOf(frequency, startDate),
        range:
          occurrences === undefined
            ? { type: 'noEnd', startDate }
            : { type: 'numbered', startDate, numberOfOccurrences: occurrences },
      },
    },
  };
};

const noIds = (...lists: unknown[]) =>
  lists.every((v) => v == null || (Array.isArray(v) && v.length === 0));

/** A number below 1; a value Pulumi does not know yet (preview) is not a number, so it passes. */
const belowOne = (value: unknown) => typeof value === 'number' && value < 1;

const known = (value: unknown) => value !== pulumi.runtime.unknownValue;

/** Graph changes reviewers in place only when they are individual users, before and after (R10). */
const usersOnly = (p: AccessReviewInputs) =>
  p.reviewerType === 'principals' &&
  !noIds(p.reviewerUserIds) &&
  noIds(p.reviewerGroupIds);

/** @internal */
export class AccessReviewResourceProvider implements BaseProvider<
  AccessReviewInputs,
  AccessReviewOutputs
> {
  constructor(private readonly name: string) {}

  async check(
    _olds: AccessReviewInputs,
    news: AccessReviewInputs,
  ): Promise<pulumi.dynamic.CheckResult> {
    const failures: pulumi.dynamic.CheckFailure[] = [];
    const fail = (property: string, reason: string) =>
      failures.push({ property, reason });
    // Plain `unknown`: inputs arrive untyped, and at preview may be Pulumi's unknown placeholder.
    const reviewerType: unknown = news.reviewerType;
    const frequency: unknown = news.frequency;
    const defaultDecision: unknown = news.defaultDecision;
    const inputs = withDefaults(news);

    if (known(reviewerType) && !REVIEWER_TYPES.includes(reviewerType as string))
      fail('reviewerType', `reviewerType must be one of ${REVIEWER_TYPES}`);
    if (
      (reviewerType === 'groupOwners' || reviewerType === 'managers') &&
      noIds(news.fallbackReviewerUserIds, news.fallbackReviewerGroupIds)
    )
      for (const property of [
        'fallbackReviewerUserIds',
        'fallbackReviewerGroupIds',
      ])
        fail(
          property,
          `reviewerType "${reviewerType}" needs a fallback reviewer`,
        );
    if (
      reviewerType === 'principals' &&
      noIds(news.reviewerUserIds, news.reviewerGroupIds)
    )
      for (const property of ['reviewerUserIds', 'reviewerGroupIds'])
        fail(
          property,
          'reviewerType "principals" needs a reviewer user or group',
        );

    // `?.`: a string that is no frequency (even an `Object` member name) has no `cycleDays`.
    const cycle = FREQUENCIES[frequency as AccessReviewFrequency]?.cycleDays;
    if (known(frequency) && cycle === undefined)
      fail('frequency', `frequency must be one of ${Object.keys(FREQUENCIES)}`);
    // A duration Pulumi does not know yet is a string placeholder: every comparison is false.
    const duration = inputs.durationInDays as number;
    if (belowOne(duration) || duration >= (cycle ?? Infinity))
      fail(
        'durationInDays',
        'durationInDays must be at least 1 and end before the next cycle',
      );
    if (belowOne(news.occurrences))
      fail('occurrences', 'occurrences must be 1 or more');
    if (belowOne(news.recommendationLookBackDays))
      fail(
        'recommendationLookBackDays',
        'recommendationLookBackDays must be 1 or more',
      );
    if ((news.descriptionForReviewers?.length ?? 0) > 256)
      fail(
        'descriptionForReviewers',
        'descriptionForReviewers must be at most 256 characters',
      );
    if (
      known(defaultDecision) &&
      !DEFAULT_DECISIONS.includes(inputs.defaultDecision as string)
    )
      fail(
        'defaultDecision',
        `defaultDecision must be one of ${DEFAULT_DECISIONS}`,
      );

    return { inputs, failures };
  }

  /**
   * A new group or reviewer type replaces the review, and so does a reviewer list change unless
   * the reviewers are users only before and after; every other input updates in place.
   */
  async diff(
    _id: string,
    olds: AccessReviewOutputs,
    news: AccessReviewInputs,
  ): Promise<pulumi.dynamic.DiffResult> {
    const lists =
      usersOnly(olds) && usersOnly(news)
        ? []
        : ['reviewerUserIds', 'reviewerGroupIds'];
    return diffProps(olds, news, {
      replaceKeys: ['groupId', 'reviewerType', ...lists],
    });
  }

  async create(
    props: AccessReviewInputs,
  ): Promise<pulumi.dynamic.CreateResult<AccessReviewOutputs>> {
    const id = await graphCreate(DEFINITIONS, toGraph(props));
    return { id, outs: props };
  }

  /** Graph takes the whole definition; it applies the changes from the next cycle on. */
  async update(
    id: string,
    _olds: AccessReviewOutputs,
    news: AccessReviewInputs,
  ): Promise<pulumi.dynamic.UpdateResult<AccessReviewOutputs>> {
    await graphRequest('PUT', `${DEFINITIONS}/${id}`, toGraph(news));
    return { outs: news };
  }

  async delete(id: string, _props: AccessReviewOutputs): Promise<void> {
    await graphRequest('DELETE', `${DEFINITIONS}/${id}`).catch(ignoreNotFound);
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
