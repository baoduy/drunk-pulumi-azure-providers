import { expect } from 'chai';
import sinon from 'sinon';
import { AccessReviewResourceProvider } from '../src';
import { graphReply, sentRequest, stubGraph, GraphStub } from './graphHarness';

// DRK-2989 Build additions, beside the frozen ATs in AccessReview.test.ts. Brief §9 Q1 resolved:
// Graph requires `dayOfMonth` on an `absoluteMonthly` recurrence, taken from the start date's day;
// the frozen ATs allow it but do not require it, so these pin it. Also pins the refusal reasons
// a preview shows, and R10 for a non-`principals` review that carries a reviewer user list.

const CONTRIBUTOR = '11111111-1111-1111-1111-111111111111';
const SECOPS = '44444444-4444-4444-4444-444444444444';
const CAROL = '55555555-5555-5555-5555-555555555555';
const DAVE = '66666666-6666-6666-6666-666666666666';

const program = (inputs: object = {}): any => ({
  displayName: 'DEV contributors review',
  groupId: CONTRIBUTOR,
  reviewerType: 'groupOwners',
  fallbackReviewerUserIds: [SECOPS],
  frequency: 'quarterly',
  startDate: '2027-02-05',
  ...inputs,
});

describe('AccessReviewResource recurrence pattern (Q1)', () => {
  let graph: GraphStub;
  beforeEach(() => {
    graph = stubGraph();
  });
  afterEach(() => sinon.restore());

  const patternSent = async (frequency: string, startDate: string) => {
    graph.fetch.resolves(graphReply(201, { id: 'ar-1' }));
    const provider = new AccessReviewResourceProvider('dev-contributors');
    const { inputs } = await provider.check(
      {} as any,
      {
        displayName: 'DEV contributors review',
        groupId: '11111111-1111-1111-1111-111111111111',
        reviewerType: 'self',
        frequency,
        startDate,
      } as any,
    );
    await provider.create(inputs as any);
    return sentRequest(graph.fetch).body.settings.recurrence.pattern;
  };

  it('sends dayOfMonth 5 on a monthly review starting 2027-02-05', async () => {
    expect(await patternSent('monthly', '2027-02-05')).to.deep.equal({
      type: 'absoluteMonthly',
      interval: 1,
      dayOfMonth: 5,
    });
  });

  it('sends dayOfMonth 31 on a quarterly review starting 2027-03-31', async () => {
    expect(await patternSent('quarterly', '2027-03-31')).to.deep.equal({
      type: 'absoluteMonthly',
      interval: 3,
      dayOfMonth: 31,
    });
  });

  it('sends no dayOfMonth on a weekly review', async () => {
    expect(await patternSent('weekly', '2027-03-31')).to.deep.equal({
      type: 'weekly',
      interval: 1,
    });
  });

  describe('check refusal reasons', () => {
    const provider = new AccessReviewResourceProvider('dev-contributors');
    for (const { inputs, failures } of [
      {
        inputs: { fallbackReviewerUserIds: [] },
        failures: [
          {
            property: 'fallbackReviewerUserIds',
            reason: 'reviewerType "groupOwners" needs a fallback reviewer',
          },
          {
            property: 'fallbackReviewerGroupIds',
            reason: 'reviewerType "groupOwners" needs a fallback reviewer',
          },
        ],
      },
      {
        inputs: { reviewerType: 'principals' },
        failures: [
          {
            property: 'reviewerUserIds',
            reason: 'reviewerType "principals" needs a reviewer user or group',
          },
          {
            property: 'reviewerGroupIds',
            reason: 'reviewerType "principals" needs a reviewer user or group',
          },
        ],
      },
      {
        inputs: { reviewerType: 'owners' },
        failures: [
          {
            property: 'reviewerType',
            reason:
              'reviewerType must be one of groupOwners,managers,self,principals',
          },
        ],
      },
      {
        inputs: { frequency: 'daily' },
        failures: [
          {
            property: 'frequency',
            reason:
              'frequency must be one of weekly,monthly,quarterly,semiAnnually,annually',
          },
        ],
      },
      {
        inputs: { durationInDays: 90 },
        failures: [
          {
            property: 'durationInDays',
            reason:
              'durationInDays must be at least 1 and end before the next cycle',
          },
        ],
      },
      {
        inputs: { occurrences: 0 },
        failures: [
          { property: 'occurrences', reason: 'occurrences must be 1 or more' },
        ],
      },
      {
        inputs: { recommendationLookBackDays: 0 },
        failures: [
          {
            property: 'recommendationLookBackDays',
            reason: 'recommendationLookBackDays must be 1 or more',
          },
        ],
      },
      {
        inputs: { descriptionForReviewers: 'r'.repeat(257) },
        failures: [
          {
            property: 'descriptionForReviewers',
            reason: 'descriptionForReviewers must be at most 256 characters',
          },
        ],
      },
      {
        inputs: { defaultDecision: 'Approve' },
        failures: [
          {
            property: 'defaultDecision',
            reason:
              'defaultDecision must be one of none,approve,deny,recommendation',
          },
        ],
      },
    ]) {
      it(`refuses ${JSON.stringify(inputs).slice(0, 60)} with its reason`, async () => {
        const result = await provider.check({} as any, program(inputs));

        expect(result.failures).to.deep.equal(failures);
      });
    }
  });

  describe('diff R10: reviewer users on a review that is not by named people', () => {
    it('replaces a managers review whose reviewer users change', async () => {
      const olds = program({
        reviewerType: 'managers',
        reviewerUserIds: [CAROL],
      });

      const result = await new AccessReviewResourceProvider(
        'dev-contributors',
      ).diff('ar-1', olds, { ...olds, reviewerUserIds: [DAVE] });

      expect(result.changes).to.equal(true);
      expect(result.replaces).to.deep.equal(['reviewerUserIds']);
    });
  });
});
