import {readFileSync,writeFileSync} from 'node:fs';
import {basename} from 'node:path';
import {createHash} from 'node:crypto';
import {downloadHandler} from './download.mjs';

const file=process.argv[2], filename=basename(file);
const version=/^KampusOne-Android-(\d+\.\d+\.\d+)-arm64\.apk$/.exec(filename)?.[1];
if (!version) throw Error('Expected a versioned APK');
const apk=readFileSync(file), size=apk.length, chunks=[], stride=3072000;
for(let i=0;i<size;i+=stride) {
  const body=apk.subarray(i,i+stride);
  const md5=createHash('md5').update(body).digest('hex');
  chunks.push({key:'releases/'+version+'/'+md5,md5,bytes:body.length});
}
const release={filename, size, sha256:createHash('sha256').update(apk).digest('hex'),chunks};
writeFileSync(process.argv[3],'export default ('+downloadHandler.toString()+')('+JSON.stringify(release)+');\n');
console.log(JSON.stringify(release));
