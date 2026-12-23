import { Logger } from '@nestjs/common';
import { preloadOccupationCatalog } from './occupation-catalog';
import { warmUpSemanticMatcher } from './semantic-matcher';

const logger = new Logger('HeadlineModel');

/**
 * Load the occupation catalog and the local model once the backend listens,
 * so the first resume after a restart is tailored like every later one.
 * Never throws: without the model, headlines use the rules alone.
 */
export async function warmUpHeadlineModel(): Promise<void> {
  const started = Date.now();
  try {
    preloadOccupationCatalog();
  } catch (error) {
    logger.warn(`Occupation catalog unavailable: ${(error as Error).message}`);
  }
  const status = await warmUpSemanticMatcher();
  if (status === 'used')
    logger.log(`Headline model ready (${Date.now() - started} ms)`);
  else
    logger.warn(
      'Headline model unavailable: headlines use the rules only. Run `npm run headline:setup -w resume-builder-backend`.',
    );
}
