import { Logger } from '@nestjs/common';

// Services log on purpose (warnings, retries); in unit tests that's noise.
Logger.overrideLogger(false);
