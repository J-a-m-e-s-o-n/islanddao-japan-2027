// @ts-check
import react from '@astrojs/react';
import vercel from '@astrojs/vercel';
import { defineConfig } from 'astro/config';

// The page itself is static; only src/pages/api runs on the server.
export default defineConfig({
  adapter: vercel(),
  integrations: [react()],
});
