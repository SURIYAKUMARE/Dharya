import { readFileSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const app = dirname(dirname(fileURLToPath(import.meta.url)));
const assets = join(app,'android/app/src/main/assets');
const read = path => readFileSync(path,'utf8').replaceAll('\r\n','\n');
const plugins = JSON.parse(read(join(assets,'capacitor.plugins.json')));
for (const plugin of ['push-notifications','local-notifications']) {
  assert(plugins.some(item => item.pkg === '@capacitor/'+plugin), 'Missing Android plugin '+plugin);
}
const { version } = JSON.parse(read(join(app,'package.json')));
assert(read(join(app,'android/app/build.gradle')).includes('versionName "'+version+'"'), 'Version mismatch');
const check = process.argv.includes('--check');
for (const name of ['index.html','manifest.json','sw.js','favicon.png','icon-192.png','icon-512.png','engihub_logo.jpg','whatsapp-doodle.svg']) {
  const web=join(app,'..',name);
  const android=join(assets,'public',name);
  const dist=join(app,'dist',name);
  const same=(a,b)=>/\.(html|js|json|svg)$/.test(name) ? read(a)===read(b) : readFileSync(a).equals(readFileSync(b));
  if (!check) {
    assert(same(dist,android),'Android assets differ from dist for '+name);
    copyFileSync(dist,web);
  }
  assert(same(web,android),'Web and Android differ for '+name);
}
console.log('PASS ENGHUB '+version+' web and Android assets, native plugins and version');
