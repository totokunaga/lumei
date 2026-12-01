module.exports = function (api) {
  api.cache(true);
  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],
    // Bundles drizzle/*.sql migrations into the app as strings (src/db/client.ts).
    plugins: [['inline-import', { extensions: ['.sql'] }]],
    env: {
      // Jest can't run `import()` without experimental VM modules, so tests
      // turn it into `require`. Metro bundles `import()` itself.
      // The app builds with React Compiler (`experiments.reactCompiler` in
      // app.json), which babel-preset-expo turns on only for Metro. Tests turn it
      // on too, so a component the compiler would cache wrongly fails here, not
      // only on a device.
      test: { plugins: ['@babel/plugin-transform-dynamic-import', 'babel-plugin-react-compiler'] },
    },
  };
};
