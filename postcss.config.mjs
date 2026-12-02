/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
    // Tailwind v4 wraps its output in cascade layers (@layer). Engines without
    // @layer support ignore those rules entirely and show the site unstyled, so
    // the layers are flattened with their priority preserved. See the file for
    // details.
    './postcss/flatten-cascade-layers.cjs': {},
    autoprefixer: {},
  },
};

export default config;
