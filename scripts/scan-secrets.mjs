import {execFileSync} from 'node:child_process';
import {lstatSync,readFileSync} from 'node:fs';
const tracked=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0');
const rules=[
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/,
  /\bsb_secret_[A-Za-z0-9_-]{18,}\b/,
  /\bAIza[A-Za-z0-9_-]{35}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];
for (const file of new Set(tracked.filter(Boolean))) {
  const stat=lstatSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile() || stat.size>2_000_000) continue;
  const contents=readFileSync(file,'utf8');
  if(rules.some(rule=>rule.test(contents))) {
    console.error('Potential secret pattern in '+file);
    process.exitCode=1;
  }
}
if(!process.exitCode) console.log('Secret patterns: no matches.');
