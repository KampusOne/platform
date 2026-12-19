const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

require('./scripts/native-learning-viewer.cjs')();
require('./scripts/native-study-reader.cjs')();

const config = getDefaultConfig(__dirname);
// The shared pure commerce helpers are also available in clean Android/web
// builds that install only mobile dependencies.
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../packages/contracts')];
module.exports = config;
