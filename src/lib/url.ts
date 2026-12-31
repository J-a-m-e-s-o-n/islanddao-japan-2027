/**
 * Site-internal links, wherever the site is mounted.
 *
 * GitHub Pages serves a project repo from `/<repo>/` and a custom domain from
 * `/`, and the deploy workflow passes whichever applies as BASE_PATH. A bare
 * `href="/overview/"` works on localhost and 404s in production, so every
 * internal link goes through here. Keep the trailing slash on page paths, or
 * Pages answers with a redirect first.
 */
export const url = (path: string): string =>
  `${import.meta.env.BASE_URL.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
