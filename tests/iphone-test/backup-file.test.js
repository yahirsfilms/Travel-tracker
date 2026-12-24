import test from 'node:test';import assert from 'node:assert/strict';
import {readBackupFile} from '../../iphone-test/backup-file.js';
const file=text=>({size:text.length,text:async()=>text});
test('selected backup text parses before any financial import or storage operation',async()=>{const raw={format:'travel-tracker',version:4,trips:[]};assert.deepEqual(await readBackupFile(file(JSON.stringify(raw))),raw);});
test('empty, oversized and malformed files fail with a safe explanation',async()=>{await assert.rejects(readBackupFile(file('')),/empty/);await assert.rejects(readBackupFile({size:20000001,text:()=>{throw Error('Must not read');}}),/20 MB/);await assert.rejects(readBackupFile(file('{bad')),/not valid JSON/);});
test('a stalled selected-file read times out and a later retry succeeds',async()=>{await assert.rejects(readBackupFile({size:10,text:()=>new Promise(()=>{})},{timeoutMs:5}),/Download it in Files/);assert.deepEqual(await readBackupFile(file('{"retry":true}')),{retry:true});});
test('late completion of a timed-out read cannot become an import result',async()=>{let finish;const slow={size:10,text:()=>new Promise(resolve=>finish=resolve)};await assert.rejects(readBackupFile(slow,{timeoutMs:5}),/unchanged/);finish('{"late":true}');assert.deepEqual(await readBackupFile(file('{"current":true}')),{current:true});});
test('an unreadable selected file rejects without producing partial JSON',async()=>{await assert.rejects(readBackupFile({size:10,text:async()=>{throw new DOMException('Fictional inaccessible file','NotReadableError');}}),/inaccessible/);});
