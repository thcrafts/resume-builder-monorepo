import { defineManifest } from '@crxjs/vite-plugin';

const atsMatches = [
  'https://boards.greenhouse.io/*',
  'https://job-boards.greenhouse.io/*',
  'https://jobs.lever.co/*',
  'https://*.workable.com/*',
  'https://apply.workable.com/*',
  'https://jobs.ashbyhq.com/*',
  'https://*.ashbyhq.com/*',
  'https://*.applytojob.com/*',
  'https://*.paylocity.com/*',
  'https://recruiting.paylocity.com/*',
];

export default defineManifest({
  manifest_version: 3,
  name: 'Rolefit Apply',
  version: '1.2.0',
  description:
    'Tailor a resume to the job you are viewing, draft the application answers and fill the form. Never submits.',
  commands: {
    'capture-job': {
      suggested_key: { default: 'Alt+Shift+1' },
      description: 'Tailor a resume for the job on this tab',
    },
    'capture-questions': {
      suggested_key: { default: 'Alt+Shift+2' },
      description: 'Draft answers for the questions on this form',
    },
    'fill-application': {
      suggested_key: { default: 'Alt+Shift+3' },
      description: 'Fill this application form (never submits)',
    },
  },
  action: {
    default_title: 'Rolefit Apply',
    default_popup: 'index.html',
  },
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
  permissions: [
    'storage',
    'activeTab',
    'scripting',
    'tabs',
    'webNavigation',
    // Saves a copy of a tailored resume when the app's folder isn't reachable.
    'downloads',
  ],
  host_permissions: [
    'http://localhost/*',
    'http://127.0.0.1/*',
    'http://*/*',
    ...atsMatches,
  ],
  optional_host_permissions: ['http://*/*', 'https://*/*'],
  content_scripts: [
    {
      matches: atsMatches,
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
      all_frames: true,
    },
  ],
});
