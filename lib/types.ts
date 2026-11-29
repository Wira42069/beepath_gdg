// Shapes shared by the server (database) and the browser.

export type Resource = { title: string; url: string; type?: string };

export type Skill = {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  prerequisites?: string[];
  resources?: Resource[];
};

export type Role = {
  id: string;
  name: string;
  tagline: string;
  icon: string;
  status: 'available' | 'coming_soon';
  /** Draft skill trees the team has not signed off yet. */
  draft?: boolean;
  skills: Skill[];
};

export type Price = { amount: number; currency: string };

export type Certificate = {
  id: string;
  title: string;
  /** Code in the Binus certification app (e.g. CERT006132). Students search it there to submit. */
  code: string | null;
  issuer: string | null;
  institution: string | null;
  category: string | null;
  description: string | null;
  outcomes: string | null;
  creditEarning: string | null;
  providerType: 'campus' | 'third_party';
  url: string | null;
  price: Price | null;
  hours: number | null;
  /** Duration as the source wrote it ("2 Hari", "1 Bulan") when it is not in hours. */
  durationText: string | null;
  level: string | null;
  sample: boolean;
  /** Set by the offline LLM pass: false = not useful for any tech career path. null = not tagged. */
  careerRelevant: boolean | null;
  /** Ways to submit it in the Binus app, from the archive's detail page (credit earning and course mapping). */
  creditOptions: CreditOption[] | null;
};

export type CreditOption = { mapId?: string; info?: string; certificates?: string; courseInfo?: string; courses?: string; note?: string };

export type MappingMethod = 'manual' | 'keyword' | 'llm';

/** A certificate recommended for a stage (skill), with the fixed match strength (0..1) and why. */
export type SkillEntry = { cert: Certificate; skillId: string; relevance: number; method: MappingMethod; reason: string | null };

/** Review totals for one certificate. Reviews belong to certificates, never to stages. */
export type ReviewAgg = { n: number; sum: number; comments: number };

/** What other students see of a review: no browser id, no name. */
export type PublicReview = { id: string; stars: number; comment: string | null; createdAt: string; updatedAt: string };

export type DatasetMeta = {
  dataSource: string;
  label: string;
  notice?: string;
  importedAt?: string;
  counts?: Record<string, number>;
};

export type DatasetInfo = {
  name: string;
  meta: DatasetMeta;
  isSample: boolean;
  certificates: number;
  /** Whether any certificate has a price / hours. Filters that can't match anything are hidden. */
  hasPrices: boolean;
  hasHours: boolean;
  /** Whether the LLM pass has marked unrelated entries. */
  hasRelevanceTags: boolean;
};
