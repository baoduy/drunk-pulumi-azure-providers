import * as pulumi from '@pulumi/pulumi';
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessReviewResource, AccessReviewResourceProvider } from '../src';
import {
  GraphStub,
  TOKEN,
  failedProperties,
  graphError,
  graphReply,
  itDeletesThroughGraph,
  itDiffs,
  itFailsOnCreateAndUpdate,
  itNeverStoresTheToken,
  sentRequest,
  stubGraph,
} from './graphHarness';

// DRK-2986 — spec rev 14 §5 "Feature: Recurring access review of one Entra ID group", with
// product-owner's option-A scope change (reviewer and fallback lists split into user and
// group ids), brief DRK-2988 rules R1–R11, Graph mapping M0–M5 and input domain D1–D11.
// No real Azure: `fetch` is stubbed. Literal GUIDs stand in for the spec's people and groups:
// a named person goes in a user list, "the group ROL SECOPS" in a group list.

const DEFINITIONS =
  'https://graph.microsoft.com/v1.0/identityGovernance/accessReviews/definitions';

const ROL_DEV_CONTRIBUTOR = '11111111-1111-1111-1111-111111111111';
const ROL_DEV_READONLY = '22222222-2222-2222-2222-222222222222';
const ROL_SECOPS = '33333333-3333-3333-3333-333333333333';
const SECOPS = '44444444-4444-4444-4444-444444444444'; // secops@drunkcoding.net
const CAROL = '55555555-5555-5555-5555-555555555555'; // carol@drunkcoding.net
const DAVE = '66666666-6666-6666-6666-666666666666'; // dave@drunkcoding.net
const OPS_LEADS = '77777777-7777-7777-7777-777777777777'; // ops-leads@drunkcoding.net

const START = '2027-02-05';

/** M0: every Graph `query` object carries `queryType: 'MicrosoftGraph'`. */
const query = (path: string, extra: object = {}) => ({
  query: path,
  queryType: 'MicrosoftGraph',
  ...extra,
});

/** A program's inputs before `check` fills the defaults. */
const program = (inputs: object = {}) => ({
  displayName: 'DEV contributors review',
  groupId: ROL_DEV_CONTRIBUTOR,
  reviewerType: 'groupOwners',
  fallbackReviewerUserIds: [SECOPS],
  frequency: 'quarterly',
  startDate: START,
  ...inputs,
});

/** R8: the defaults `check` fills for a non-weekly review. */
const DEFAULTS = {
  durationInDays: 14,
  justificationRequired: true,
  recommendationsEnabled: true,
  recommendationLookBackDays: 30,
  mailNotificationsEnabled: true,
  reminderNotificationsEnabled: true,
  defaultDecision: 'none',
  autoApplyDecisions: false,
};

/** M4 with the R8 defaults, for a quarterly review starting 2027-02-05 with no end. */
const DEFAULT_SETTINGS = {
  justificationRequiredOnApproval: true,
  recommendationsEnabled: true,
  recommendationLookBackDuration: 'P30D',
  mailNotificationsEnabled: true,
  reminderNotificationsEnabled: true,
  defaultDecisionEnabled: false,
  defaultDecision: 'None',
  autoApplyDecisionsEnabled: false,
  instanceDurationInDays: 14,
  applyActions: [{ '@odata.type': '#microsoft.graph.removeAccessApplyAction' }],
  recurrence: {
    pattern: { type: 'absoluteMonthly', interval: 3 },
    range: { type: 'noEnd', startDate: '2027-02-05' },
  },
};

/** M1: the direct user members of ROL DEV CONTRIBUTOR. */
const CONTRIBUTOR_SCOPE = {
  '@odata.type': '#microsoft.graph.accessReviewQueryScope',
  query:
    '/groups/11111111-1111-1111-1111-111111111111/members/microsoft.graph.user',
  queryType: 'MicrosoftGraph',
};

const OWNERS_OF_CONTRIBUTOR = [
  query('/groups/11111111-1111-1111-1111-111111111111/owners'),
];
const SECOPS_USER = [query('/users/44444444-4444-4444-4444-444444444444')];
const SECOPS_GROUP = [
  query('/groups/33333333-3333-3333-3333-333333333333/transitiveMembers'),
];
const CAROL_USER = [query('/users/55555555-5555-5555-5555-555555555555')];

/**
 * Brief §9 Q1 leaves open whether an `absoluteMonthly` pattern also carries `dayOfMonth`:
 * it is either absent or the start date's day (5). Every other key is compared exactly.
 */
const expectBody = (sent: any, expected: object) => {
  const pattern = sent?.settings?.recurrence?.pattern;
  if (pattern?.type === 'absoluteMonthly' && 'dayOfMonth' in pattern) {
    expect(pattern.dayOfMonth).to.equal(5);
    delete pattern.dayOfMonth;
  }
  expect(sent).to.deep.equal(expected);
};

describe('AccessReviewResource', () => {
  let graph: GraphStub;

  beforeEach(() => {
    graph = stubGraph();
  });

  afterEach(() => sinon.restore());

  const provider = () => new AccessReviewResourceProvider('dev-contributors');
  const check = (news: any) => provider().check({} as any, news);
  const diff = (olds: any, news: any) => provider().diff('ar-1', olds, news);

  /** "When the platform team deploys it": preview `check`, then `create` with its inputs. */
  const deploy = async (news: object) => {
    graph.fetch.resolves(graphReply(201, { id: 'ar-1' }));
    const checked = await check(news);
    expect(failedProperties(checked)).to.deep.equal([]);
    const created = await provider().create(checked.inputs as any);
    expect(graph.fetch.callCount).to.equal(1);
    const sent = sentRequest(graph.fetch);
    expect(sent.method).to.equal('POST');
    expect(sent.url).to.equal(DEFINITIONS);
    expect(sent.authorization).to.equal(`Bearer ${TOKEN}`);
    return { checked, created, body: sent.body };
  };

  /**
   * A change that replaces the review: preview `diff`, then Pulumi creates the new review
   * (Graph answers id `ar-2`) and deletes the old one (`ar-1`).
   */
  const replace = async (deployed: object, wanted: object) => {
    graph.fetch.onFirstCall().resolves(graphReply(201, { id: 'ar-2' }));
    graph.fetch.onSecondCall().resolves(graphReply(204));

    const planned = await diff(deployed, wanted);
    const created = await provider().create(wanted as any);
    await provider().delete('ar-1', deployed as any);

    expect(planned.changes).to.equal(true);
    expect(graph.fetch.callCount).to.equal(2);
    const post = sentRequest(graph.fetch, 0);
    expect(post.method).to.equal('POST');
    expect(post.url).to.equal(DEFINITIONS);
    expect(created.id).to.equal('ar-2');
    const del = sentRequest(graph.fetch, 1);
    expect(del.method).to.equal('DELETE');
    expect(del.url).to.equal(
      'https://graph.microsoft.com/v1.0/identityGovernance/accessReviews/definitions/ar-1',
    );
    return { planned, body: post.body };
  };

  /** "When the platform team previews the deployment": `check` only; no Graph call. */
  const preview = async (news: object) => {
    const result = await check(news);
    expect(graph.fetch.callCount).to.equal(0); // no review is created in Entra ID
    return result;
  };

  describe('Feature: Recurring access review of one Entra ID group', () => {
    it('Scenario: A quarterly review of a group is created with the default rules', async () => {
      const news = program();

      const { checked, created, body } = await deploy(news);

      expect(checked.inputs).to.deep.equal({ ...news, ...DEFAULTS }); // R8
      expectBody(body, {
        displayName: 'DEV contributors review',
        scope: CONTRIBUTOR_SCOPE,
        reviewers: OWNERS_OF_CONTRIBUTOR,
        fallbackReviewers: SECOPS_USER,
        settings: DEFAULT_SETTINGS,
      });
      expect(created.id).to.equal('ar-1');
      expect(created.outs).to.deep.equal({ ...news, ...DEFAULTS });
    });

    it('Scenario: Nested groups and service principals are not reviewed', async () => {
      const { body } = await deploy(program({ groupId: ROL_DEV_READONLY }));

      expect(body.scope).to.deep.equal({
        '@odata.type': '#microsoft.graph.accessReviewQueryScope',
        query:
          '/groups/22222222-2222-2222-2222-222222222222/members/microsoft.graph.user',
        queryType: 'MicrosoftGraph',
      });
    });

    describe('Scenario Outline: Each reviewer choice reaches Entra ID', () => {
      for (const { reviewers, inputs, asked } of [
        {
          reviewers: 'group owners',
          inputs: { reviewerType: 'groupOwners' },
          asked: OWNERS_OF_CONTRIBUTOR,
        },
        {
          reviewers: 'managers',
          inputs: { reviewerType: 'managers' },
          asked: [query('./manager', { queryRoot: 'decisions' })],
        },
        {
          reviewers: 'the members themselves',
          inputs: { reviewerType: 'self' },
          asked: [],
        },
        {
          reviewers: '"carol@drunkcoding.net"',
          inputs: { reviewerType: 'principals', reviewerUserIds: [CAROL] },
          asked: CAROL_USER,
        },
        {
          reviewers: 'the group "ROL SECOPS"',
          inputs: {
            reviewerType: 'principals',
            reviewerGroupIds: [ROL_SECOPS],
          },
          asked: SECOPS_GROUP,
        },
      ]) {
        it(`${reviewers}`, async () => {
          const { body } = await deploy(program(inputs));

          expect(body.reviewers).to.deep.equal(asked);
          expect(body.fallbackReviewers).to.deep.equal(SECOPS_USER);
        });
      }

      it('"carol@drunkcoding.net" and the group "ROL SECOPS" together: users first, then groups (M2)', async () => {
        const { body } = await deploy(
          program({
            reviewerType: 'principals',
            reviewerUserIds: [CAROL],
            reviewerGroupIds: [ROL_SECOPS],
          }),
        );

        expect(body.reviewers).to.deep.equal([...CAROL_USER, ...SECOPS_GROUP]);
      });
    });

    describe('Scenario Outline: The fallback reviewer gets the review when a member has no primary reviewer', () => {
      it('ROL DEV CONTRIBUTOR | managers | "secops@drunkcoding.net"', async () => {
        const { body } = await deploy(
          program({
            reviewerType: 'managers',
            fallbackReviewerUserIds: [SECOPS],
          }),
        );

        expect(body.reviewers).to.deep.equal([
          query('./manager', { queryRoot: 'decisions' }),
        ]);
        expect(body.fallbackReviewers).to.deep.equal(SECOPS_USER);
      });

      it('ROL DEV READONLY | group owners | the group "ROL SECOPS"', async () => {
        const { fallbackReviewerUserIds: _none, ...news } = program({
          groupId: ROL_DEV_READONLY,
          reviewerType: 'groupOwners',
          fallbackReviewerGroupIds: [ROL_SECOPS],
        }) as any;

        const { body } = await deploy(news);

        expect(body.reviewers).to.deep.equal([
          query('/groups/22222222-2222-2222-2222-222222222222/owners'),
        ]);
        expect(body.fallbackReviewers).to.deep.equal(SECOPS_GROUP);
      });
    });

    describe('Scenario Outline: Fallback reviewers are optional for self-review and named reviewers', () => {
      for (const { reviewers, inputs, fallback, held } of [
        {
          reviewers: 'the members themselves',
          inputs: { reviewerType: 'self' },
          fallback: undefined,
          held: [],
        },
        {
          reviewers: 'the members themselves',
          inputs: { reviewerType: 'self' },
          fallback: [SECOPS],
          held: SECOPS_USER,
        },
        {
          reviewers: '"carol@drunkcoding.net"',
          inputs: { reviewerType: 'principals', reviewerUserIds: [CAROL] },
          fallback: undefined,
          held: [],
        },
        {
          reviewers: '"carol@drunkcoding.net"',
          inputs: { reviewerType: 'principals', reviewerUserIds: [CAROL] },
          fallback: [SECOPS],
          held: SECOPS_USER,
        },
      ]) {
        it(`${reviewers} | ${fallback ? 'fallback reviewer "secops@drunkcoding.net"' : 'no fallback reviewer'}`, async () => {
          const { fallbackReviewerUserIds: _none, ...news } = program(
            inputs,
          ) as any;
          if (fallback) news.fallbackReviewerUserIds = fallback;

          const { body } = await deploy(news);

          expect(body.fallbackReviewers).to.deep.equal(held);
        });
      }
    });

    describe('Scenario Outline: Reviewer settings without a reviewer are refused', () => {
      for (const { reviewers, inputs, given, fields } of [
        {
          reviewers: 'group owners',
          inputs: { reviewerType: 'groupOwners' },
          given: 'no fallback reviewer',
          fields: ['fallbackReviewerUserIds', 'fallbackReviewerGroupIds'],
        },
        {
          reviewers: 'managers',
          inputs: { reviewerType: 'managers' },
          given: 'no fallback reviewer',
          fields: ['fallbackReviewerUserIds', 'fallbackReviewerGroupIds'],
        },
        {
          reviewers: 'named people',
          inputs: { reviewerType: 'principals' },
          given: 'nobody named',
          fields: ['reviewerUserIds', 'reviewerGroupIds'],
        },
      ]) {
        it(`${reviewers} | ${given} | fails on ${fields.join(' and ')}`, async () => {
          const { fallbackReviewerUserIds: _none, ...news } = program(
            inputs,
          ) as any;

          const result = await preview(news);

          expect(failedProperties(result)).to.have.members(fields);
          expect(failedProperties(result)).to.have.lengthOf(2);
        });
      }
    });

    describe('Scenario Outline: Schedule values outside their limits are refused', () => {
      for (const { frequency, setting, inputs, field } of [
        {
          frequency: 'weekly',
          setting: 'a duration of 7 days',
          inputs: { durationInDays: 7 },
          field: 'durationInDays',
        },
        {
          frequency: 'monthly',
          setting: 'a duration of 0 days',
          inputs: { durationInDays: 0 },
          field: 'durationInDays',
        },
        {
          frequency: 'quarterly',
          setting: '0 cycles',
          inputs: { occurrences: 0 },
          field: 'occurrences',
        },
        {
          frequency: 'quarterly',
          setting: 'a recommendation look-back of 0 days',
          inputs: { recommendationLookBackDays: 0 },
          field: 'recommendationLookBackDays',
        },
      ]) {
        it(`${frequency} | ${setting} | fails on ${field}`, async () => {
          const result = await preview(program({ frequency, ...inputs }));

          expect(failedProperties(result)).to.deep.equal([field]);
        });
      }
    });

    describe('Scenario Outline: A reviewer description over 256 characters is refused', () => {
      it('256 | passes', async () => {
        const result = await preview(
          program({ descriptionForReviewers: 'r'.repeat(256) }),
        );

        expect(failedProperties(result)).to.deep.equal([]);
      });

      it('257 | fails on "reviewer description" and no review is created in Entra ID', async () => {
        const result = await preview(
          program({ descriptionForReviewers: 'r'.repeat(257) }),
        );

        expect(failedProperties(result)).to.deep.equal([
          'descriptionForReviewers',
        ]);
      });
    });

    describe('Scenario Outline: Each frequency reaches Entra ID', () => {
      for (const { frequency, repeat, pattern, days } of [
        {
          frequency: 'weekly',
          repeat: 'every week',
          pattern: { type: 'weekly', interval: 1 },
          days: 6,
        },
        {
          frequency: 'monthly',
          repeat: 'every month',
          pattern: { type: 'absoluteMonthly', interval: 1 },
          days: 14,
        },
        {
          frequency: 'quarterly',
          repeat: 'every 3 months',
          pattern: { type: 'absoluteMonthly', interval: 3 },
          days: 14,
        },
        {
          frequency: 'semiAnnually',
          repeat: 'every 6 months',
          pattern: { type: 'absoluteMonthly', interval: 6 },
          days: 14,
        },
        {
          frequency: 'annually',
          repeat: 'every year',
          pattern: { type: 'absoluteMonthly', interval: 12 },
          days: 14,
        },
      ]) {
        it(`${frequency} | ${repeat} | ${days}`, async () => {
          const { body } = await deploy(program({ frequency }));

          expectBody(body.settings, {
            ...DEFAULT_SETTINGS,
            instanceDurationInDays: days,
            recurrence: {
              pattern,
              range: { type: 'noEnd', startDate: '2027-02-05' },
            },
          });
        });
      }
    });

    describe('Scenario Outline: The longest allowed duration is accepted for each frequency', () => {
      for (const { frequency, days } of [
        { frequency: 'weekly', days: 6 },
        { frequency: 'monthly', days: 27 },
        { frequency: 'quarterly', days: 89 },
        { frequency: 'semiAnnually', days: 179 },
        { frequency: 'annually', days: 364 },
      ]) {
        it(`${frequency} | ${days}`, async () => {
          const result = await preview(
            program({ frequency, durationInDays: days }),
          );

          expect(failedProperties(result)).to.deep.equal([]);
          expect((result.inputs as any).durationInDays).to.equal(days);
        });
      }
    });

    it('Scenario: A review with a number of cycles ends after them', async () => {
      const { body } = await deploy(
        program({ frequency: 'monthly', occurrences: 4 }),
      );

      expect(body.settings.recurrence.range).to.deep.equal({
        type: 'numbered',
        startDate: '2027-02-05',
        numberOfOccurrences: 4,
      });
    });

    it('Scenario: A weekly review with no duration stays open 6 days', async () => {
      const result = await preview(program({ frequency: 'weekly' }));

      expect(failedProperties(result)).to.deep.equal([]);
      expect((result.inputs as any).durationInDays).to.equal(6);
    });

    it('Scenario: Custom rules reach Entra ID', async () => {
      const { body } = await deploy(
        program({
          frequency: 'monthly',
          justificationRequired: false,
          recommendationsEnabled: false,
          mailNotificationsEnabled: false,
          reminderNotificationsEnabled: false,
          autoApplyDecisions: true,
        }),
      );

      expectBody(body.settings, {
        justificationRequiredOnApproval: false,
        recommendationsEnabled: false,
        recommendationLookBackDuration: 'P30D',
        mailNotificationsEnabled: false,
        reminderNotificationsEnabled: false,
        defaultDecisionEnabled: false,
        defaultDecision: 'None',
        autoApplyDecisionsEnabled: true,
        instanceDurationInDays: 14,
        applyActions: [
          { '@odata.type': '#microsoft.graph.removeAccessApplyAction' },
        ],
        recurrence: {
          pattern: { type: 'absoluteMonthly', interval: 1 },
          range: { type: 'noEnd', startDate: '2027-02-05' },
        },
      });
    });

    it('Scenario: A custom recommendation look-back reaches Entra ID', async () => {
      const { body } = await deploy(
        program({ frequency: 'monthly', recommendationLookBackDays: 60 }),
      );

      expect(body.settings.recommendationsEnabled).to.equal(true);
      expect(body.settings.recommendationLookBackDuration).to.equal('P60D');
    });

    describe('Scenario Outline: Each default decision reaches Entra ID', () => {
      for (const { decision, sent } of [
        { decision: 'approve', sent: 'Approve' },
        { decision: 'deny', sent: 'Deny' },
        { decision: 'recommendation', sent: 'Recommendation' },
      ]) {
        it(`${decision}`, async () => {
          const { body } = await deploy(
            program({ frequency: 'monthly', defaultDecision: decision }),
          );

          expect(body.settings.defaultDecisionEnabled).to.equal(true);
          expect(body.settings.defaultDecision).to.equal(sent);
        });
      }
    });

    describe('Scenario Outline: A denied user is removed from the group when decisions apply', () => {
      for (const { auto, by, enabled } of [
        { auto: 'on', by: 'automatically at the end', enabled: true },
        { auto: 'off', by: 'by an administrator', enabled: false },
      ]) {
        it(`${auto} | ${by}`, async () => {
          const { body } = await deploy(
            program({ autoApplyDecisions: enabled }),
          );

          expect(body.settings.applyActions).to.deep.equal([
            { '@odata.type': '#microsoft.graph.removeAccessApplyAction' },
          ]);
          expect(body.settings.autoApplyDecisionsEnabled).to.equal(enabled);
        });
      }
    });

    describe('Scenario Outline: Changing a setting updates the review in place', () => {
      /** The deployed state: a quarterly review by carol with fallback secops, defaults filled. */
      const deployed = {
        displayName: 'DEV contributors review',
        descriptionForAdmins: 'Quarterly access review of DEV contributors',
        descriptionForReviewers:
          'Please confirm each member still needs access',
        groupId: ROL_DEV_CONTRIBUTOR,
        reviewerType: 'principals',
        reviewerUserIds: [CAROL],
        fallbackReviewerUserIds: [SECOPS],
        frequency: 'quarterly',
        startDate: START,
        ...DEFAULTS,
      };
      const deployedBody = {
        displayName: 'DEV contributors review',
        descriptionForAdmins: 'Quarterly access review of DEV contributors',
        descriptionForReviewers:
          'Please confirm each member still needs access',
        scope: CONTRIBUTOR_SCOPE,
        reviewers: CAROL_USER,
        fallbackReviewers: SECOPS_USER,
        settings: DEFAULT_SETTINGS,
      };

      for (const { setting, change, sent } of [
        {
          setting: 'the name to "Quarterly review - DEV contributors"',
          change: { displayName: 'Quarterly review - DEV contributors' },
          sent: { displayName: 'Quarterly review - DEV contributors' },
        },
        {
          setting: 'the admin description',
          change: { descriptionForAdmins: 'Owned by SecOps' },
          sent: { descriptionForAdmins: 'Owned by SecOps' },
        },
        {
          setting: 'the reviewer description',
          change: {
            descriptionForReviewers: 'Remove anyone who left the team',
          },
          sent: { descriptionForReviewers: 'Remove anyone who left the team' },
        },
        {
          setting: 'the reviewers to "dave@drunkcoding.net"',
          change: { reviewerUserIds: [DAVE] },
          sent: {
            reviewers: [query('/users/66666666-6666-6666-6666-666666666666')],
          },
        },
        {
          setting: 'the fallback reviewer to "ops-leads@drunkcoding.net"',
          change: { fallbackReviewerUserIds: [OPS_LEADS] },
          sent: {
            fallbackReviewers: [
              query('/users/77777777-7777-7777-7777-777777777777'),
            ],
          },
        },
        {
          setting: 'the frequency to monthly',
          change: { frequency: 'monthly' },
          sent: {
            settings: {
              ...DEFAULT_SETTINGS,
              recurrence: {
                pattern: { type: 'absoluteMonthly', interval: 1 },
                range: { type: 'noEnd', startDate: '2027-02-05' },
              },
            },
          },
        },
        {
          setting: 'the duration to 7 days',
          change: { durationInDays: 7 },
          sent: {
            settings: { ...DEFAULT_SETTINGS, instanceDurationInDays: 7 },
          },
        },
        {
          setting: 'justification on approval to off',
          change: { justificationRequired: false },
          sent: {
            settings: {
              ...DEFAULT_SETTINGS,
              justificationRequiredOnApproval: false,
            },
          },
        },
      ]) {
        it(`${setting}`, async () => {
          graph.fetch.resolves(graphReply(204));
          const wanted = { ...deployed, ...change };

          const checked = await check(wanted);
          const planned = await diff(deployed, checked.inputs);
          const updated = await provider().update(
            'ar-1',
            deployed as any,
            checked.inputs as any,
          );

          expect(failedProperties(checked)).to.deep.equal([]);
          expect(planned.changes).to.equal(true);
          expect(planned.replaces ?? []).to.deep.equal([]);
          expect(graph.fetch.callCount).to.equal(1);
          const request = sentRequest(graph.fetch);
          expect(request.method).to.equal('PUT');
          expect(request.url).to.equal(
            'https://graph.microsoft.com/v1.0/identityGovernance/accessReviews/definitions/ar-1',
          );
          expect(request.authorization).to.equal(`Bearer ${TOKEN}`);
          expectBody(request.body, { ...deployedBody, ...sent });
          expect(updated.outs).to.deep.equal(wanted);
        });
      }
    });

    describe('Scenario Outline: A reviewer change Entra ID cannot apply in place replaces the review', () => {
      const OWNERS = { reviewerType: 'groupOwners' };
      const MANAGERS = { reviewerType: 'managers' };
      const SELF = { reviewerType: 'self' };
      const BY_CAROL = { reviewerType: 'principals', reviewerUserIds: [CAROL] };
      const BY_SECOPS = {
        reviewerType: 'principals',
        reviewerGroupIds: [ROL_SECOPS],
      };

      for (const { from, to, olds, news, replaces, asked } of [
        {
          from: 'group owners',
          to: '"carol@drunkcoding.net"',
          olds: OWNERS,
          news: BY_CAROL,
          replaces: ['reviewerType', 'reviewerUserIds'],
          asked: CAROL_USER,
        },
        {
          from: '"carol@drunkcoding.net"',
          to: 'managers',
          olds: BY_CAROL,
          news: MANAGERS,
          replaces: ['reviewerType', 'reviewerUserIds'],
          asked: [query('./manager', { queryRoot: 'decisions' })],
        },
        {
          from: 'the members themselves',
          to: 'the group "ROL SECOPS"',
          olds: SELF,
          news: BY_SECOPS,
          replaces: ['reviewerType', 'reviewerGroupIds'],
          asked: SECOPS_GROUP,
        },
        {
          from: '"carol@drunkcoding.net"',
          to: 'the group "ROL SECOPS"',
          olds: BY_CAROL,
          news: BY_SECOPS,
          replaces: ['reviewerUserIds', 'reviewerGroupIds'],
          asked: SECOPS_GROUP,
        },
        {
          from: 'the group "ROL SECOPS"',
          to: '"carol@drunkcoding.net"',
          olds: BY_SECOPS,
          news: BY_CAROL,
          replaces: ['reviewerUserIds', 'reviewerGroupIds'],
          asked: CAROL_USER,
        },
      ]) {
        it(`${from} | ${to}`, async () => {
          const { planned, body } = await replace(
            { ...program(olds), ...DEFAULTS },
            { ...program(news), ...DEFAULTS },
          );

          expect(planned.replaces).to.have.members(replaces);
          expect(planned.replaces).to.have.lengthOf(replaces.length);
          expect(body.reviewers).to.deep.equal(asked);
        });
      }
    });

    it('Scenario: Changing the reviewed group replaces the review', async () => {
      const deployed = { ...program(), ...DEFAULTS };

      const { planned, body } = await replace(deployed, {
        ...deployed,
        groupId: ROL_DEV_READONLY,
      });

      expect(planned.replaces).to.deep.equal(['groupId']);
      expect(body.scope.query).to.equal(
        '/groups/22222222-2222-2222-2222-222222222222/members/microsoft.graph.user',
      );
      expect(body.reviewers).to.deep.equal([
        query('/groups/22222222-2222-2222-2222-222222222222/owners'),
      ]);
    });

    describe('Scenario: Removing the resource deletes the review', () => {
      itDeletesThroughGraph(
        () => graph,
        () => provider().delete('ar-1', { ...program(), ...DEFAULTS } as any),
        'https://graph.microsoft.com/v1.0/identityGovernance/accessReviews/definitions/ar-1',
      );
    });

    it('Scenario: A review already deleted in Entra ID is removed without error', async () => {
      graph.fetch.resolves(graphError(404, 'Resource not found'));

      await provider().delete('ar-1', { ...program(), ...DEFAULTS } as any);

      expect(graph.fetch.callCount).to.equal(1);
      expect(sentRequest(graph.fetch).method).to.equal('DELETE');
    });

    it('Scenario: A second deployment with no change changes nothing', async () => {
      // The state the first deployment stored: the program with the R8 defaults filled.
      const deployed = { ...program(), ...DEFAULTS };

      const checked = await check(program());
      const planned = await diff(deployed, checked.inputs);

      expect(failedProperties(checked)).to.deep.equal([]);
      expect(planned.changes).to.equal(false);
      expect(planned.replaces ?? []).to.deep.equal([]);
      expect(graph.fetch.callCount).to.equal(0);
    });

    it('Scenario: The review id is given back', async () => {
      const { created } = await deploy(program());
      expect(created.id).to.equal('ar-1');

      // The public resource registers as `csp:AccessReviews:<name>` and exposes that id.
      const registered: string[] = [];
      await pulumi.runtime.setMocks(
        {
          newResource: (args) => {
            registered.push(args.name);
            return { id: 'ar-1', state: args.inputs };
          },
          call: (args) => args.inputs,
        },
        'access-review-test',
        'test',
        false,
      );
      const review = new AccessReviewResource('dev-contributors', {
        displayName: 'DEV contributors review',
        groupId: ROL_DEV_CONTRIBUTOR,
        reviewerType: 'groupOwners',
        fallbackReviewerUserIds: [SECOPS],
        frequency: 'quarterly',
        startDate: START,
      });
      const id = await new Promise((resolve) => review.id.apply(resolve));

      expect(id).to.equal('ar-1');
      expect(registered).to.deep.equal(['csp:AccessReviews:dev-contributors']);
    });

    describe('Scenario: An identity without the access review permission is refused', () => {
      itFailsOnCreateAndUpdate(
        () => graph,
        () => provider().create({ ...program(), ...DEFAULTS } as any),
        () =>
          provider().update(
            'ar-1',
            { ...program(), ...DEFAULTS } as any,
            {
              ...program(),
              ...DEFAULTS,
              displayName: 'Quarterly review - DEV contributors',
            } as any,
          ),
      );
    });

    itNeverStoresTheToken(() => graph, provider, {
      declared: { ...program(), ...DEFAULTS },
      created: { id: 'ar-1' },
      id: 'ar-1',
      change: { displayName: 'Quarterly review - DEV contributors' },
    });
  });

  describe('check — input domain (brief §6a)', () => {
    describe('D1 (R1): group owners and managers need a fallback reviewer', () => {
      for (const reviewerType of ['groupOwners', 'managers']) {
        for (const { given, fallback, fields } of [
          {
            given: 'both fallback lists empty',
            fallback: {
              fallbackReviewerUserIds: [],
              fallbackReviewerGroupIds: [],
            },
            fields: ['fallbackReviewerUserIds', 'fallbackReviewerGroupIds'],
          },
          {
            given: 'fallback users only',
            fallback: { fallbackReviewerUserIds: [SECOPS] },
            fields: [],
          },
          {
            given: 'fallback groups only',
            fallback: { fallbackReviewerGroupIds: [ROL_SECOPS] },
            fields: [],
          },
          {
            given: 'a fallback group list Pulumi does not know yet',
            fallback: { fallbackReviewerGroupIds: pulumi.runtime.unknownValue },
            fields: [],
          },
        ]) {
          it(`${reviewerType} with ${given} ${fields.length ? 'is refused' : 'passes'}`, async () => {
            const { fallbackReviewerUserIds: _none, ...news } = program({
              reviewerType,
            }) as any;

            const result = await preview({ ...news, ...fallback });

            expect(failedProperties(result)).to.have.members(fields);
            expect(failedProperties(result)).to.have.lengthOf(fields.length);
          });
        }
      }
    });

    describe('D3 (R2): named reviewers need at least one user or group', () => {
      for (const { given, reviewers, fields } of [
        {
          given: 'both reviewer lists empty',
          reviewers: { reviewerUserIds: [], reviewerGroupIds: [] },
          fields: ['reviewerUserIds', 'reviewerGroupIds'],
        },
        {
          given: 'users only',
          reviewers: { reviewerUserIds: [CAROL] },
          fields: [],
        },
        {
          given: 'groups only',
          reviewers: { reviewerGroupIds: [ROL_SECOPS] },
          fields: [],
        },
      ]) {
        it(`principals with ${given} ${fields.length ? 'is refused' : 'passes'}`, async () => {
          const result = await preview(
            program({ reviewerType: 'principals', ...reviewers }),
          );

          expect(failedProperties(result)).to.have.members(fields);
          expect(failedProperties(result)).to.have.lengthOf(fields.length);
        });
      }
    });

    describe('D4 (R3–R6): each bound', () => {
      for (const { frequency, cycle } of [
        { frequency: 'weekly', cycle: 7 },
        { frequency: 'monthly', cycle: 28 },
        { frequency: 'quarterly', cycle: 90 },
        { frequency: 'semiAnnually', cycle: 180 },
        { frequency: 'annually', cycle: 365 },
      ]) {
        it(`${frequency}: a duration of ${cycle} days (the cycle length) is refused`, async () => {
          const result = await preview(
            program({ frequency, durationInDays: cycle }),
          );

          expect(failedProperties(result)).to.deep.equal(['durationInDays']);
        });

        it(`${frequency}: a duration of 0 days is refused`, async () => {
          const result = await preview(
            program({ frequency, durationInDays: 0 }),
          );

          expect(failedProperties(result)).to.deep.equal(['durationInDays']);
        });
      }

      it('a duration of 1 day passes', async () => {
        const result = await preview(program({ durationInDays: 1 }));

        expect(failedProperties(result)).to.deep.equal([]);
      });

      for (const field of ['occurrences', 'recommendationLookBackDays']) {
        it(`${field} 0 is refused naming it`, async () => {
          const result = await preview(program({ [field]: 0 }));

          expect(failedProperties(result)).to.deep.equal([field]);
        });

        it(`${field} 1 passes and is kept`, async () => {
          const result = await preview(program({ [field]: 1 }));

          expect(failedProperties(result)).to.deep.equal([]);
          expect((result.inputs as any)[field]).to.equal(1);
        });
      }

      it('occurrences absent passes and stays absent (no end)', async () => {
        const result = await preview(program());

        expect(failedProperties(result)).to.deep.equal([]);
        expect(result.inputs).to.not.have.property('occurrences');
      });

      it('recommendationLookBackDays absent passes with the default 30', async () => {
        const result = await preview(program());

        expect((result.inputs as any).recommendationLookBackDays).to.equal(30);
      });
    });

    describe('D7 (R7): enum values', () => {
      for (const { field, value } of [
        { field: 'reviewerType', value: 'owners' },
        { field: 'frequency', value: 'daily' },
        { field: 'defaultDecision', value: 'Approve' },
      ]) {
        it(`${field} "${value}" is refused naming ${field}`, async () => {
          const result = await preview(program({ [field]: value }));

          expect(failedProperties(result)).to.deep.equal([field]);
        });
      }

      for (const field of ['reviewerType', 'frequency', 'defaultDecision']) {
        it(`${field} Pulumi does not know yet (preview) skips its rule`, async () => {
          const result = await preview(
            program({ [field]: pulumi.runtime.unknownValue }),
          );

          expect(failedProperties(result)).to.deep.equal([]);
        });
      }
    });

    describe('R8: defaults never override a value the program set', () => {
      it('keeps every rule the program set', async () => {
        const rules = {
          durationInDays: 20,
          justificationRequired: false,
          recommendationsEnabled: false,
          recommendationLookBackDays: 45,
          mailNotificationsEnabled: false,
          reminderNotificationsEnabled: false,
          defaultDecision: 'deny',
          autoApplyDecisions: true,
        };

        const result = await preview(program(rules));

        expect(result.inputs).to.deep.equal(program(rules));
      });
    });
  });

  describe('diff — input domain D8 and rules R9–R11', () => {
    const byUsers = {
      ...program({ reviewerType: 'principals', reviewerUserIds: [CAROL] }),
      ...DEFAULTS,
    };
    const diffOf = (olds: any, news: any) => diff(olds, news);

    describe('principals by users only', () => {
      itDiffs(diffOf, byUsers, [
        {
          input: 'reviewerUserIds (users → users)',
          change: { reviewerUserIds: [DAVE] },
          replaces: [],
        },
        {
          input: 'reviewerGroupIds (users → users + group)',
          change: { reviewerGroupIds: [ROL_SECOPS] },
          replaces: ['reviewerGroupIds'],
        },
        {
          input: 'fallbackReviewerGroupIds',
          change: { fallbackReviewerGroupIds: [ROL_SECOPS] },
          replaces: [],
        },
        {
          input: 'startDate',
          change: { startDate: '2027-03-01' },
          replaces: [],
        },
        {
          input: 'occurrences',
          change: { occurrences: 4 },
          replaces: [],
        },
        {
          input: 'recommendationLookBackDays',
          change: { recommendationLookBackDays: 60 },
          replaces: [],
        },
        {
          input: 'defaultDecision',
          change: { defaultDecision: 'deny' },
          replaces: [],
        },
        {
          input: 'mailNotificationsEnabled',
          change: { mailNotificationsEnabled: false },
          replaces: [],
        },
        {
          input: 'autoApplyDecisions',
          change: { autoApplyDecisions: true },
          replaces: [],
        },
      ]);

      it('updates in place when the users change and the group list goes from absent to empty', async () => {
        const result = await diff(byUsers, {
          ...byUsers,
          reviewerUserIds: [DAVE],
          reviewerGroupIds: [],
        });

        expect(result.changes).to.equal(true);
        expect(result.replaces ?? []).to.deep.equal([]);
      });
    });

    describe('managers', () => {
      itDiffs(
        diffOf,
        { ...program({ reviewerType: 'managers' }), ...DEFAULTS },
        [
          {
            input: 'reviewerUserIds (a reviewer list changed)',
            change: { reviewerUserIds: [CAROL] },
            replaces: ['reviewerUserIds'],
          },
        ],
      );
    });

    it('self → principals replaces through reviewerType and the new list', async () => {
      const olds = { ...program({ reviewerType: 'self' }), ...DEFAULTS };
      const result = await diff(olds, {
        ...olds,
        reviewerType: 'principals',
        reviewerUserIds: [CAROL],
      });

      expect(result.changes).to.equal(true);
      expect(result.replaces).to.have.members([
        'reviewerType',
        'reviewerUserIds',
      ]);
    });
  });
});
