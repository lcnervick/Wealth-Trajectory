export interface IntroVisualCard {
  title: string;
  summary: string;
  points: string[];
}

export interface IntroContent {
  title: string;
  subtitle: string;
  flowTitle: string;
  flowSteps: string[];
  cards: IntroVisualCard[];
  footerNote: string;
  continueLabel: string;
}

export const introContent: IntroContent = {
  title: 'What This Tool Does',
  subtitle:
    'This is a forward-looking planning tool. You can rearrange debt payments and asset contributions to preview how those choices may change your financial path over future years.',
  flowTitle: 'How It Works',
  flowSteps: ['Your Inputs Today', 'Monthly Projection Engine', 'Future Balance Outcomes'],
  cards: [
    {
      title: 'Compounding Growth',
      summary: 'Growth earning growth over time.',
      points: [
        'When assets earn returns, future returns are calculated on a larger balance.',
        'This can create accelerating growth as months and years pass.',
        'The tool helps compare how contribution changes can impact long-run compounding.',
      ],
    },
    {
      title: 'Debt Snowball',
      summary: 'Rolling freed payments into the next debt.',
      points: [
        'As a debt gets paid off, its payment dollars become available for another debt.',
        'This can increase payoff speed while keeping total cash usage controlled.',
        'The planner shows how snowball choices affect debt timelines and net worth.',
      ],
    },
    {
      title: 'Balanced Strategy',
      summary: 'Responsible debt payoff while building assets.',
      points: [
        'You can test scenarios where debt is reduced while some money still goes to assets.',
        'This helps evaluate tradeoffs instead of choosing only one side.',
        'Use the outputs as planning guidance, then verify real account terms before decisions.',
      ],
    },
  ],
  footerNote:
    'Use this as a scenario lab, not a guarantee. Real rates, terms, and life events can change.',
  continueLabel: 'Continue',
};
