const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

require('./scripts/native-learning-viewer.cjs')();
require('./scripts/native-study-reader.cjs')();
require('./scripts/native-map-bundle.cjs')();

const config = getDefaultConfig(__dirname);
config.maxWorkers = 2;
// The shared pure commerce helpers are also available in clean Android/web
// builds that install only mobile dependencies.
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../packages/contracts')];
module.exports = config;
