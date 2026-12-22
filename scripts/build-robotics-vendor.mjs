import {build} from 'esbuild';
import {copyFile} from 'node:fs/promises';
await build({stdin:{contents:`export * as THREE from 'three'; export { OrbitControls } from 'three/addons/controls/OrbitControls.js'; export { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';`,resolveDir:process.cwd()},bundle:true,minify:true,format:'esm',target:'es2022',legalComments:'eof',outfile:'dist/robotics/vendor/three-robotics.mjs'});
await copyFile('node_modules/three/LICENSE','dist/robotics/vendor/THREE-LICENSE.txt');
