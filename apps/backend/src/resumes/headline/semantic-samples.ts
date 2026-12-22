/** Representative work performed in each specialty. These are reference
 * sentences only and never become résumé content. Compound specialties are
 * evaluated through their constituent specialties. */
export const SEMANTIC_SAMPLES: Readonly<Record<string, readonly string[]>> = {
  frontend: [
    'Built interactive customer-facing browser interfaces and reusable visual components.',
    'Implemented responsive screens, client-side state and user interaction flows.',
    'Created dynamic web pages that update product information in response to customer interactions.',
    'Implemented interactive shopping screens with live cart updates and responsive page behavior.',
    'Developed multistep client-side forms with interactive validation, keyboard navigation and accessible controls.',
  ],
  backend: [
    'Implemented server request handlers, business logic and persistent data services.',
    'Developed server-side services that process customer transactions and database operations.',
  ],
  api: [
    'Designed HTTP endpoints and request response contracts for other applications.',
    'Implemented interfaces for clients to retrieve and update resources over HTTP.',
  ],
  web: [
    'Built browser-based applications and responsive websites for customers.',
    'Developed web pages with browser interactions and accessible layouts.',
  ],
  'design-systems': [
    'Created reusable visual components, typography tokens and shared interface libraries.',
  ],
  accessibility: [
    'Improved keyboard navigation, screen reader compatibility and accessible interaction patterns.',
  ],
  performance: [
    'Profiled application bottlenecks and reduced response times and resource consumption.',
  ],
  mobile: [
    'Built smartphone applications and optimized native device interactions.',
    'Shipped cross-platform phone features using device sensors and mobile navigation.',
  ],
  microservices: [
    'Decomposed monoliths into independently deployable services with isolated responsibilities.',
  ],
  distributed: [
    'Designed fault-tolerant software across multiple nodes with replication and coordination.',
  ],
  integration: [
    'Connected independent business applications by synchronizing data and implementing communication interfaces.',
  ],
  platform: [
    'Built shared application infrastructure and reusable services for product engineering teams.',
  ],
  'developer-tools': [
    'Created command-line utilities, SDKs and tooling to automate software developer workflows.',
  ],
  systems: [
    'Implemented low-level software components that manage operating resources and system services.',
  ],
  embedded: [
    'Programmed microcontrollers and integrated software with electronic hardware devices.',
    'Developed low-level control logic for resource-constrained hardware.',
  ],
  firmware: [
    'Programmed device boot sequences, hardware registers and microcontroller control routines.',
  ],
  'operating-systems': [
    'Implemented kernel scheduling, memory management and device driver components.',
  ],
  'real-time': [
    'Implemented deterministic scheduling and time-critical control with strict execution deadlines.',
  ],
  robotics: [
    'Developed motion planning and sensor feedback control for autonomous robots.',
  ],
  automotive: [
    'Implemented vehicle control software, diagnostics and automotive communication buses.',
  ],
  iot: [
    'Connected sensor-equipped physical devices to remote monitoring and communication services.',
  ],
  'device-software': [
    'Implemented device control software and hardware communication interfaces.',
  ],
  graphics: [
    'Programmed rendering pipelines, shaders and visual geometry processing.',
  ],
  simulation: [
    'Built computational models that reproduce the behavior of physical systems over time.',
  ],
  enterprise: [
    'Developed business applications that administer organizational records and operational processes.',
  ],
  erp: [
    'Implemented integrated business applications for inventory, procurement, finance and resource planning.',
  ],
  crm: [
    'Implemented customer relationship workflows, lead records and sales pipeline functionality.',
  ],
  mainframe: [
    'Maintained transaction processing programs and batch jobs on enterprise mainframe systems.',
  ],
  game: [
    'Developed gameplay mechanics, player interactions and video game features.',
  ],
  'game-engine': [
    'Implemented reusable rendering, physics and scene-management systems for games.',
  ],
  multiplayer: [
    'Implemented real-time synchronization of player state across networked game clients.',
  ],
  blockchain: [
    'Implemented distributed ledger transactions, consensus mechanisms and cryptographically linked records.',
  ],
  web3: [
    'Developed decentralized applications that connect wallets to on-chain transactions.',
  ],
  'smart-contract': [
    'Implemented and tested programs that execute business rules on a distributed ledger.',
    'Developed on-chain programs that enforce transaction conditions and securely transfer assets.',
  ],
  protocol: [
    'Implemented network message formats and state transitions for interoperable systems.',
  ],
  defi: [
    'Developed decentralized lending, liquidity pools and automated exchange protocols.',
  ],
  'applied-science': [
    'Designed statistical experiments and evaluated predictive models against experimental data.',
  ],
  ai: [
    'Built intelligent applications that use trained models to automate decisions and reasoning.',
    'Integrated model-driven inference into production features that understand or generate human language.',
    'Developed services that interpret customer requests by applying trained intelligent models.',
  ],
  ml: [
    'Trained predictive models on historical labeled data and evaluated their accuracy.',
    'Developed algorithms that learn patterns from examples to classify or predict new observations.',
    'Designed supervised learning classifiers and evaluated predictive accuracy on held-out examples.',
  ],
  genai: [
    'Built applications that use generative models to synthesize new text, images or code.',
  ],
  llm: [
    'Integrated large language models into applications and optimized their inference and output quality.',
  ],
  rag: [
    'Combined document retrieval with language model generation to produce answers grounded in retrieved content.',
  ],
  agents: [
    'Built autonomous language-model workflows that plan tasks and invoke tools to accomplish goals.',
  ],
  'ai-automation': [
    'Automated business workflows using model-based reasoning and intelligent decision making.',
  ],
  'conversational-ai': [
    'Developed dialogue systems that understand natural language requests and provide contextual responses.',
  ],
  'deep-learning': [
    'Trained multilayer neural networks and optimized their parameters using backpropagation.',
  ],
  nlp: [
    'Developed algorithms to extract entities, classify text and understand natural language.',
  ],
  vision: [
    'Trained image recognition systems to detect objects and classify visual inputs.',
  ],
  mlops: [
    'Automated training, model deployment, evaluation and monitoring of production predictive systems.',
  ],
  'ml-platform': [
    'Built shared infrastructure for experiment tracking, model training and serving predictions.',
  ],
  'ai-platform': [
    'Built shared inference services and computing infrastructure for intelligent applications.',
  ],
  prompt: [
    'Designed and evaluated language-model instructions to improve response quality and task accuracy.',
  ],
  cloud: [
    'Provisioned managed compute, storage and network services on hosted infrastructure.',
    'Deployed scalable applications using managed virtual servers and cloud resources.',
  ],
  devops: [
    'Automated software delivery and provisioned infrastructure to improve production deployments.',
    'Maintained release workflows, deployment environments and operational automation.',
  ],
  cicd: [
    'Automated build, test and release stages triggered by source code changes.',
    'Implemented continuous delivery workflows that deploy validated software automatically.',
    'Configured source control pipelines to compile code, execute tests and publish artifacts after each merge.',
  ],
  sre: [
    'Maintained production availability, responded to outages and established service reliability objectives.',
  ],
  infrastructure: [
    'Provisioned and maintained compute resources, networks and configuration using infrastructure automation.',
  ],
  automation: [
    'Replaced repetitive business tasks with automated approval and processing workflows.',
  ],
  data: [
    'Built pipelines that ingest, transform and load records into analytical storage.',
    'Processed large volumes of source data into curated datasets for downstream analytics.',
    'Collected event streams from external systems, cleaned and aggregated their records and loaded analytical tables.',
  ],
  etl: [
    'Extracted records from source systems, transformed their schema and loaded them into destination stores.',
  ],
  analytics: [
    'Designed reusable analytical datasets, dimensional models and data transformations for reporting.',
  ],
  database: [
    'Designed database schemas and indexes, optimized queries and implemented storage logic.',
  ],
  dbadmin: [
    'Administered database instances, backups, replication, recovery and performance maintenance.',
  ],
  search: [
    'Implemented document indexing, query relevance ranking and retrieval for users.',
  ],
  recommendations: [
    'Built personalized systems that rank items based on user behavior and preferences.',
  ],
  observability: [
    'Instrumented services with metrics, structured logging and distributed traces to diagnose failures.',
  ],
  qa: [
    'Verified expected behavior against acceptance criteria, reproduced defects and documented test results.',
    'Created test cases covering user scenarios and investigated failures before releases.',
  ],
  'qa-automation': [
    'Created automated test scripts that exercise application workflows and assert expected outcomes.',
    'Integrated repeatable automated checks into releases to detect regressions.',
    'Wrote browser-driven scripts to replay user actions and assert application behavior before each release.',
  ],
  'manual-qa': [
    'Manually exercised user workflows, compared outcomes with requirements and recorded defects.',
  ],
  'api-qa': [
    'Sent requests to service endpoints and verified response status, payload and error behavior.',
  ],
  'performance-qa': [
    'Ran load and stress tests to measure throughput, latency and degradation under concurrent traffic.',
  ],
  'security-qa': [
    'Executed tests to verify security controls and detect exploitable application behavior.',
    'Tested access control by sending unauthorized requests and verifying that protected operations were denied.',
  ],
  'mobile-qa': [
    'Tested smartphone application behavior on different devices, operating systems and screen sizes.',
  ],
  'frontend-qa': [
    'Tested browser interactions, visual behavior and user interface workflows across browsers.',
  ],
  'backend-qa': [
    'Verified server business logic, data consistency and service responses using integration tests.',
  ],
  'test-infra': [
    'Built shared test environments, fixtures and frameworks for reliable software verification.',
  ],
  security: [
    'Identified vulnerabilities, implemented protective controls and remediated security risks.',
  ],
  appsec: [
    'Protected applications from injection attacks by validating user input and encoding unsafe output.',
    'Identified insecure code paths and fixed authentication, authorization and vulnerability issues.',
  ],
  'cloud-security': [
    'Hardened hosted infrastructure by implementing cloud access restrictions and security posture controls.',
  ],
  'network-security': [
    'Configured network segmentation, firewall policies and intrusion detection controls.',
  ],
  'infrastructure-security': [
    'Hardened servers and applied system security controls to reduce infrastructure attack surfaces.',
  ],
  devsecops: [
    'Integrated vulnerability scanning and security checks into automated build and deployment workflows.',
  ],
  iam: [
    'Implemented identity federation, least privilege permissions and access management policies.',
  ],
  penetration: [
    'Simulated adversarial attacks and exploited controlled vulnerabilities to identify security weaknesses.',
  ],
  vulnerability: [
    'Identified, prioritized and remediated vulnerabilities based on exploitability and impact.',
  ],
  crypto: [
    'Implemented cryptographic algorithms, key management and secure encryption protocols.',
  ],
  gis: [
    'Implemented geographic coordinate processing, spatial queries and interactive mapping features.',
  ],
  networking: [
    'Implemented network protocol communication, packet routing and connection management.',
  ],
  research: [
    'Developed computational tools that support scientific experiments and reproducible analysis.',
  ],
  edge: [
    'Deployed computation near connected devices to process data locally and reduce communication latency.',
  ],
  transformation: [
    'Modernized legacy business systems and digitized manual organizational processes.',
  ],
};

/** Hard negatives contain relevant vocabulary but describe insufficient or
 * neighboring work. Similarity to these samples lowers confidence. */
export const SEMANTIC_NEGATIVES = [
  'Completed training and tutorials about a technology without delivering work.',
  'Studied concepts and gained familiarity with tools for a future role.',
  'Collaborated with a specialist team that performed the technical implementation.',
  'Reviewed reports prepared by other engineers and attended project meetings.',
  'Maintained spreadsheets and tracked project status for a technical team.',
  'Developed generic customer account forms and basic application features.',
  'Managed project timelines and communicated requirements to developers.',
];

export const SPECIALTY_NEGATIVES: Readonly<Record<string, readonly string[]>> =
  {
    ai: [
      'Used AI coding assistants to write ordinary software.',
      'Integrated a conventional rules-based workflow and static business logic.',
    ],
    ml: [
      'Analyzed historical data with SQL and calculated descriptive statistics.',
      'Called a prebuilt prediction API without developing a predictive model.',
    ],
    genai: ['Used a chatbot to draft documentation and emails.'],
    llm: ['Used a language model coding assistant for routine development.'],
    qa: [
      'Fixed bugs identified by the QA team and developed new features.',
      'Reviewed test results produced by other engineers.',
    ],
    'qa-automation': [
      'Automated data processing and deployment tasks.',
      'Manually checked application behavior without writing test scripts.',
    ],
    'security-qa': [
      'Tested ordinary successful API responses and application functionality without testing security restrictions.',
    ],
    'manual-qa': [
      'Implemented automated checks without manually executing test scenarios.',
    ],
    appsec: [
      'Developed ordinary login features and followed security instructions from the security team.',
    ],
    security: [
      'Attended security awareness training and followed company policies.',
    ],
    data: ['Queried an existing database to create a one-time report.'],
    dbadmin: ['Used an existing database to store application records.'],
    cloud: [
      'Used an existing hosted application without provisioning infrastructure.',
    ],
    cicd: ['Committed code and used an existing deployment workflow.'],
    frontend: [
      'Developed server-side request handlers consumed by a separate frontend team.',
    ],
    backend: [
      'Designed customer interface layouts and consumed an existing API.',
      'Built client-side screens and visual components that render data returned by another service.',
    ],
    api: ['Consumed external API endpoints to display data in an application.'],
    mobile: ['Made browser web pages responsive for different screen sizes.'],
    game: [
      'Developed marketing websites and promotional content for video games.',
    ],
    'smart-contract': [
      'Used an existing wallet provider to display blockchain balances.',
    ],
  };
