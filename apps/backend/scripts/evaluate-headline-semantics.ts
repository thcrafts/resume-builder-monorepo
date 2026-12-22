import { performance } from 'node:perf_hooks';
import {
  SEMANTIC_EVALUATION,
  SEMANTIC_VALIDATION,
} from './headline-semantic-evaluation.fixture';
import corpus from '../src/resumes/headline/role-corpus.fixture.json';
import { SPECIALTIES } from '../src/resumes/headline/catalog';
import { SEMANTIC_SAMPLES } from '../src/resumes/headline/semantic-samples';
import { parseRole } from '../src/resumes/headline/title';
import {
  selectResumeHeadlineDecision,
  selectResumeHeadlineWithSemantics,
} from '../src/resumes/resume-headline';
import {
  loadSemanticEncoder,
  readReferenceVectors,
  type EncodeSentences,
  type ReferenceVector,
} from '../src/resumes/headline/semantic-model';
import {
  acceptsSemanticMatch,
  SemanticMatcher,
  semanticScores,
} from '../src/resumes/headline/semantic-matcher';

const profileTitle = 'Senior Software Engineer';

async function evaluateSamples(
  samples: readonly { specialty: string; text: string; expected: boolean }[],
  encode: EncodeSentences,
  references: ReferenceVector[],
  matcher: SemanticMatcher,
) {
  const start = performance.now();
  const vectors = await encode(samples.map(({ text }) => text));
  const batchMs = performance.now() - start;
  const singleTimings: number[] = [];
  const results = [] as Array<
    (typeof samples)[number] & {
      positive: number;
      negative: number;
      margin: number;
      matched: boolean;
      singleMatched: boolean;
      headlineChanged: boolean;
      headline: string | undefined;
    }
  >;
  for (const [index, row] of samples.entries()) {
    const score = semanticScores(row.specialty, vectors[index], references);
    const singleStart = performance.now();
    const [single] = await encode([row.text]);
    singleTimings.push(performance.now() - singleStart);
    const singleMatched = acceptsSemanticMatch(
      semanticScores(row.specialty, single, references),
    );
    const specialty = SPECIALTIES.find(({ id }) => id === row.specialty)!;
    const postingTitle = specialty.headline ?? `${specialty.label} Engineer`;
    const input = {
      profileTitle,
      postingTitle,
      experience: [{ title: profileTitle, achievements: [row.text] }],
    };
    const baseline = selectResumeHeadlineDecision(input);
    const result = await selectResumeHeadlineWithSemantics(
      input,
      (statements, specialties, summary) =>
        matcher.match(statements, specialties, summary),
    );
    results.push({
      ...row,
      ...score,
      matched: acceptsSemanticMatch(score),
      singleMatched,
      headlineChanged: baseline.headline !== result.headline,
      headline: result.headline,
    });
  }
  console.table(
    results.map(
      ({
        specialty,
        expected,
        matched,
        singleMatched,
        headlineChanged,
        positive,
        negative,
        margin,
      }) => ({
        specialty,
        expected,
        matched,
        singleMatched,
        headlineChanged,
        positive: positive.toFixed(3),
        negative: negative.toFixed(3),
        margin: margin.toFixed(3),
      }),
    ),
  );
  const falsePositives = results.filter(
    (row) =>
      !row.expected &&
      (row.matched || row.singleMatched || row.headline !== profileTitle),
  );
  const falseNegatives = results.filter(
    (row) => row.expected && (!row.matched || !row.singleMatched),
  );
  console.log(
    JSON.stringify({
      samples: results.length,
      falsePositives: falsePositives.length,
      falseNegatives: falseNegatives.length,
      batchMs: Math.round(batchMs),
      warmSingleP95Ms: Math.round(
        singleTimings.sort((a, b) => a - b)[
          Math.floor(singleTimings.length * 0.95)
        ],
      ),
    }),
  );
  if (falsePositives.length) console.log('Incorrect matches:', falsePositives);
  if (falseNegatives.length)
    console.log(
      'Missed matches:',
      falseNegatives.map(({ specialty, text }) => ({ specialty, text })),
    );
  return falsePositives.length;
}

async function evaluate() {
  const start = performance.now();
  const encode = await loadSemanticEncoder();
  const references = await readReferenceVectors();
  console.log(
    `Local model loaded in ${Math.round(performance.now() - start)} ms`,
  );
  const matcher = new SemanticMatcher(() =>
    Promise.resolve({ encode, references }),
  );
  console.log('Calibration examples');
  const falsePositives = await evaluateSamples(
    SEMANTIC_EVALUATION,
    encode,
    references,
    matcher,
  );
  console.log('Independent validation examples');
  const validationFalsePositives = await evaluateSamples(
    SEMANTIC_VALIDATION,
    encode,
    references,
    matcher,
  );
  const unrelatedChanges: string[] = [];
  for (const postingTitle of corpus.flatMap(({ titles }) => titles)) {
    const specialty = parseRole(postingTitle)?.primary;
    const input = {
      profileTitle,
      postingTitle,
      mode: 'adaptive' as const,
      // A summary that resembles the target is insufficient when actual work
      // has no supporting experience. Keep this adversarial regression case.
      summary: specialty ? SEMANTIC_SAMPLES[specialty.id]?.[0] : undefined,
      experience: [
        {
          title: profileTitle,
          achievements: [
            'Developed customer account forms.',
            'Supported a specialist team during a project.',
            'Completed training in advanced software engineering.',
          ],
        },
      ],
    };
    const result = await selectResumeHeadlineWithSemantics(
      input,
      (statements, specialties, summary) =>
        matcher.match(statements, specialties, summary),
    );
    if (result.headline !== profileTitle) unrelatedChanges.push(postingTitle);
  }
  console.log(JSON.stringify({ unrelatedChanges }));
  if (falsePositives || validationFalsePositives || unrelatedChanges.length)
    process.exitCode = 1;
}

evaluate().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
