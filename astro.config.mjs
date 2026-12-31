// @ts-check
import { defineConfig } from 'astro/config';

import react from '@astrojs/react';

// Both are set by .github/workflows/deploy.yml from the repo's own GitHub
// Pages settings, so a project URL (/<repo>/) and a custom domain (/) both
// work with nothing to edit here. Locally neither is set.
export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  base: process.env.BASE_PATH || '/',
  integrations: [react()],
});
