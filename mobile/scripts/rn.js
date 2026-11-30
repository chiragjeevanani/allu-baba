// Runs the React Native CLI from this project's real path.
//
// On Windows, VS Code can open a terminal in d:\ instead of D:\. Metro treats those as different
// folders and fails with "Failed to get the SHA-1". The npm scripts use this file to avoid that.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = fs.realpathSync.native(path.join(__dirname, '..'));
const cli = path.join(root, 'node_modules', 'react-native', 'cli.js');

const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
child.on('exit', code => process.exit(code ?? 1));
