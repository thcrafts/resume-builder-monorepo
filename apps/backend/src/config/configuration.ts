export default () => ({
  port: parseInt(process.env.PORT || '3000', 10),
  database: {
    uri: process.env.DATABASE_URL,
  },
  encryption: {
    key: process.env.ENCRYPTION_KEY,
  },
  jwt: {
    secret: process.env.JWT_SECRET,
  },
  typesense: {
    host: process.env.TYPESENSE_HOST || 'localhost',
    port: parseInt(process.env.TYPESENSE_PORT || '8118', 10),
    protocol: process.env.TYPESENSE_PROTOCOL || 'http',
    apiKey: process.env.TYPESENSE_API_KEY || 'dev-typesense-key',
  },
  jobs: {
    /** Cheap model used only to extract a job description when the ATS feed had none. */
    enrichModel: process.env.JOB_ENRICH_MODEL || 'openai/gpt-4o-mini',
  },
});
