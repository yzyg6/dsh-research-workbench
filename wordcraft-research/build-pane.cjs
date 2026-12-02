const path = require('node:path');
const root = path.resolve(__dirname, '..');
const modules = ['ui-deps', 'editor-deps'].map(name => path.join(root, '_scratch/tmp', name, 'node_modules'));
require(require.resolve('esbuild', {paths: modules})).buildSync({
  entryPoints: [path.join(root, 'src/client/DesktopResearchPane.jsx')],
  outfile: path.join(__dirname, 'pane.js'),
  bundle: true, nodePaths: modules, format: 'iife', minify: true,
  loader: {'.css': 'text'}, target: 'chrome120', define: {'process.env.NODE_ENV': '"production"'},
});
