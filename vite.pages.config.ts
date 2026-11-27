// Build for the GitHub Pages "try it in your browser" build.
// The only difference from the default config is `base`: the site is served
// from https://<user>.github.io/bitcoinwallet/, so asset URLs must be
// prefixed with the repository name or every import 404s.
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/bitcoinwallet/',
  plugins: [react()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
