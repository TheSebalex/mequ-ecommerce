// El paquete compartido @ecom/pos-core vive fuera de esta carpeta (../packages): Metro debe vigilarlo y resolver
// React Native desde este proyecto.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const packages = path.resolve(__dirname, '../packages');
config.watchFolders = [...(config.watchFolders ?? []), packages];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
config.resolver.unstable_enableSymlinks = true;
module.exports = config;
