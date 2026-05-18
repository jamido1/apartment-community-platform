/** @type {import('@nestjs/cli/lib/compiler/webpack-defaults').WebpackConfigFactory} */
module.exports = (options) => ({
  ...options,
  // postgres is an ESM-first package that webpack 5 mishandles when bundled
  // into CommonJS output. Marking it external lets Node.js load it natively.
  externals: [
    ...(Array.isArray(options.externals) ? options.externals : []),
    'postgres',
  ],
});
