/** Calibration examples kept separate from the reference sample catalog. */
export const SEMANTIC_EVALUATION = [
  {
    specialty: 'frontend',
    text: 'Created checkout screens that update cart totals as shoppers change quantities.',
    expected: true,
  },
  {
    specialty: 'frontend',
    text: 'Maintained server endpoints that supply data to the browser.',
    expected: false,
  },
  {
    specialty: 'backend',
    text: 'Implemented transaction processing logic that validates and persists incoming customer orders.',
    expected: true,
  },
  {
    specialty: 'backend',
    text: 'Built visual components that display records retrieved from an existing service.',
    expected: false,
  },
  {
    specialty: 'api',
    text: 'Exposed customer records via versioned HTTP routes supporting reads and updates.',
    expected: true,
  },
  {
    specialty: 'api',
    text: 'Consumed existing service endpoints to retrieve records for a dashboard.',
    expected: false,
  },
  {
    specialty: 'mobile',
    text: 'Shipped native phone screens with touch gestures and offline device storage.',
    expected: true,
  },
  {
    specialty: 'mobile',
    text: 'Updated a desktop website to adapt to smaller screens.',
    expected: false,
  },
  {
    specialty: 'ml',
    text: 'Trained a classifier to recognize fraudulent transactions from labeled examples.',
    expected: true,
  },
  {
    specialty: 'ml',
    text: 'Calculated aggregate transaction statistics and created monthly SQL reports.',
    expected: false,
  },
  {
    specialty: 'ai',
    text: 'Developed an intelligent service that uses learned models to interpret customer queries.',
    expected: true,
  },
  {
    specialty: 'ai',
    text: 'Used a coding assistant to suggest improvements for regular JavaScript applications.',
    expected: false,
  },
  {
    specialty: 'rag',
    text: 'Retrieved relevant knowledge-base passages and supplied them to a language model to answer questions.',
    expected: true,
  },
  {
    specialty: 'rag',
    text: 'Created a keyword search feature that lists relevant documentation.',
    expected: false,
  },
  {
    specialty: 'cicd',
    text: 'Configured workflows to compile, verify and publish packages whenever code changes merge.',
    expected: true,
  },
  {
    specialty: 'cicd',
    text: 'Ran the existing release workflow when the engineering team requested it.',
    expected: false,
  },
  {
    specialty: 'data',
    text: 'Collected raw event records from multiple sources and reshaped them into tables for analysis.',
    expected: true,
  },
  {
    specialty: 'data',
    text: 'Queried a customer database and exported results into a spreadsheet.',
    expected: false,
  },
  {
    specialty: 'dbadmin',
    text: 'Scheduled database snapshot backups and restored replica instances after outages.',
    expected: true,
  },
  {
    specialty: 'dbadmin',
    text: 'Implemented application forms that saved customer details in a database.',
    expected: false,
  },
  {
    specialty: 'qa',
    text: 'Exercised checkout scenarios, verified expected outcomes and recorded reproducible failures.',
    expected: true,
  },
  {
    specialty: 'qa',
    text: 'Fixed issues reported by quality assurance engineers.',
    expected: false,
  },
  {
    specialty: 'qa-automation',
    text: 'Wrote scripts that simulate checkout actions and assert order outcomes on every release.',
    expected: true,
  },
  {
    specialty: 'qa-automation',
    text: 'Wrote scripts that copy transaction records between storage systems.',
    expected: false,
  },
  {
    specialty: 'appsec',
    text: 'Prevented script injection by sanitizing untrusted user input and escaping rendered values.',
    expected: true,
  },
  {
    specialty: 'appsec',
    text: 'Implemented login and signup forms as specified by the security team.',
    expected: false,
  },
  {
    specialty: 'embedded',
    text: 'Programmed a controller to read hardware sensor signals and actuate motors.',
    expected: true,
  },
  {
    specialty: 'embedded',
    text: 'Built a web dashboard displaying data collected by hardware devices.',
    expected: false,
  },
  {
    specialty: 'erp',
    text: 'Integrated purchase orders, warehouse stock and vendor invoice processing in a business suite.',
    expected: true,
  },
  {
    specialty: 'erp',
    text: 'Built an isolated customer feedback form used by an enterprise client.',
    expected: false,
  },
  {
    specialty: 'game',
    text: 'Implemented character movement, collision responses and player scoring for a video game.',
    expected: true,
  },
  {
    specialty: 'game',
    text: 'Developed a website that advertises upcoming video games.',
    expected: false,
  },
  {
    specialty: 'smart-contract',
    text: 'Implemented on-chain escrow logic that automatically releases funds when conditions are satisfied.',
    expected: true,
  },
  {
    specialty: 'smart-contract',
    text: 'Created forms for clients to view balances through an existing blockchain provider.',
    expected: false,
  },
  {
    specialty: 'search',
    text: 'Indexed product descriptions and ranked results according to query relevance.',
    expected: true,
  },
  {
    specialty: 'search',
    text: 'Added a search box connected to an existing product discovery service.',
    expected: false,
  },
  {
    specialty: 'gis',
    text: 'Processed latitude and longitude observations and rendered location markers on interactive maps.',
    expected: true,
  },
  {
    specialty: 'gis',
    text: 'Displayed an existing map image in a corporate website.',
    expected: false,
  },
] as const;

/** Independent examples run after choosing the similarity and margin rules. */
export const SEMANTIC_VALIDATION = [
  {
    specialty: 'frontend',
    text: 'Implemented an interactive wizard with keyboard navigation and real-time field validation.',
    expected: true,
  },
  {
    specialty: 'frontend',
    text: 'Implemented a shopping cart calculation service that returns pricing to the client.',
    expected: false,
  },
  {
    specialty: 'backend',
    text: 'Developed server handlers that settle invoices and update stored account balances.',
    expected: true,
  },
  {
    specialty: 'backend',
    text: 'Built a dashboard that visualizes responses from the existing invoice service.',
    expected: false,
  },
  {
    specialty: 'ml',
    text: 'Developed a predictive classifier that learns from known outcomes and measures prediction accuracy on unseen examples.',
    expected: true,
  },
  {
    specialty: 'ml',
    text: 'Created reporting dashboards that display predictions supplied by data scientists.',
    expected: false,
  },
  {
    specialty: 'ai',
    text: 'Implemented a model-driven assistant that understands incoming support requests and drafts contextual responses.',
    expected: true,
  },
  {
    specialty: 'ai',
    text: 'Created a static decision tree using predefined rules to route support requests.',
    expected: false,
  },
  {
    specialty: 'qa-automation',
    text: 'Implemented browser scripts that replay purchasing scenarios and assert output values before each deployment.',
    expected: true,
  },
  {
    specialty: 'qa-automation',
    text: 'Created deployment scripts that copy application files to web servers.',
    expected: false,
  },
  {
    specialty: 'appsec',
    text: 'Protected user-facing services against injection by validating untrusted parameters and escaping dangerous markup.',
    expected: true,
  },
  {
    specialty: 'appsec',
    text: 'Developed login functionality according to requirements provided by security specialists.',
    expected: false,
  },
  {
    specialty: 'data',
    text: 'Transformed raw clickstream logs into aggregated partitions for downstream reporting.',
    expected: true,
  },
  {
    specialty: 'data',
    text: 'Developed a weekly dashboard from a prepared analytics table.',
    expected: false,
  },
  {
    specialty: 'cloud',
    text: 'Provisioned virtual hosts and managed network resources to scale services on demand.',
    expected: true,
  },
  {
    specialty: 'cloud',
    text: 'Maintained a checklist for an existing hosted service used by customers.',
    expected: false,
  },
  {
    specialty: 'security-qa',
    text: 'Verified authorization restrictions by attempting disallowed requests and checking access was denied.',
    expected: true,
  },
  {
    specialty: 'security-qa',
    text: 'Verified successful order creation by sending requests to service endpoints.',
    expected: false,
  },
] as const;
