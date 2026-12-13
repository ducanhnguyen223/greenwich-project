import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, writeFile, readdir, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPdfConverter} from '../src/pdf-converter.ts';

// Real subprocess fixture: tests our argv/files/lifecycle without requiring office in CI.
async function fixture(mode, run) {
  const root=await mkdtemp(join(tmpdir(),'vanban-pdf-test-'));
  const jobs=join(root,'jobs'); await mkdir(jobs);
  const binary=join(root,'office');
  await writeFile(binary,`#!${process.execPath}
import fs from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const args=process.argv.slice(2), out=args[args.indexOf('--outdir')+1];
const input=args.at(-1), profile=fileURLToPath(args.find(x=>x.startsWith('-env:UserInstallation=')).slice(22));
if (!args.includes('--headless') || !args.includes('pdf:writer_pdf_Export') ||
    !fs.existsSync(profile) || fs.readFileSync(input).subarray(0,2).toString()!=='PK' ||
    (fs.statSync(input).mode&0o777)!==0o600) process.exit(7);
fs.writeFileSync(${JSON.stringify(join(root,'started'))},String(process.pid));
if (${JSON.stringify(mode)}==='slow') {setInterval(()=>{},1000);}
else if (${JSON.stringify(mode)}==='error') {process.stderr.write('PRIVATE diagnostic');process.exit(9);}
else if (${JSON.stringify(mode)}!=='missing') {
 const bytes=${JSON.stringify(mode)}==='oversize'?Buffer.alloc(10*1024*1024+1):Buffer.from('%PDF-1.7\\n'+ 'x'.repeat(600)+'\\n%%EOF\\n');
 fs.writeFileSync(join(out,'document.pdf'),${JSON.stringify(mode)}==='invalid'?Buffer.from('not PDF'):bytes);
}
`,{mode:0o700});
  try {await run({root,jobs,binary});} finally {await rm(root,{recursive:true,force:true});}
}
const errorCode=code=>error=>{assert.equal(error.code,code);assert.doesNotMatch(error.message,/PRIVATE|vanban-pdf-test/);return true;};
test('converts with private isolated profile and removes job files on success',async()=>{
  await fixture('ok',async({jobs,binary})=>{
    const convert=createPdfConverter({binary,tempRoot:jobs});
    const result=await convert(Buffer.from('PK fixture'));
    assert.equal(result.subarray(0,5).toString(),'%PDF-');
    assert.deepEqual(await readdir(jobs),[]);
    await convert(Buffer.from('PK second'));
    assert.deepEqual(await readdir(jobs),[]);
  });
});
for (const [mode,code] of [['error','pdf_failed'],['missing','pdf_failed'],['invalid','pdf_invalid'],['oversize','pdf_invalid']]) {
  test('refuses '+mode+' output and cleans temporary files',async()=>{
    await fixture(mode,async({jobs,binary})=>{
      await assert.rejects(createPdfConverter({binary,tempRoot:jobs})(Buffer.from('PK fixture')),errorCode(code));
      assert.deepEqual(await readdir(jobs),[]);
    });
  });
}
test('reports a missing renderer without exposing the executable path',async()=>{
  await fixture('ok',async({jobs})=>{
    await assert.rejects(createPdfConverter({binary:join(jobs,'not-installed'),tempRoot:jobs})(Buffer.from('PK')),errorCode('pdf_unavailable'));
    assert.deepEqual(await readdir(jobs),[]);
  });
});
test('times out a stuck renderer, releases capacity and removes its profile',async()=>{
  await fixture('slow',async({jobs,binary})=>{
    const convert=createPdfConverter({binary,tempRoot:jobs,timeoutMs:300});
    await assert.rejects(convert(Buffer.from('PK')),errorCode('pdf_timeout'));
    assert.deepEqual(await readdir(jobs),[]);
    await assert.rejects(convert(Buffer.from('PK')),errorCode('pdf_timeout'));
  });
});
test('rejects concurrent work without creating a queue; cancellation kills the child',async()=>{
  await fixture('slow',async({root,jobs,binary})=>{
    const convert=createPdfConverter({binary,tempRoot:jobs});
    const controller=new AbortController();
    const first=convert(Buffer.from('PK'),controller.signal);
    const rejected=assert.rejects(first,errorCode('pdf_cancelled'));
    await assert.rejects(convert(Buffer.from('PK')),errorCode('pdf_busy'));
    let pid;
    for(let i=0;i<200;i++) {
      try {pid=Number(await readFile(join(root,'started'),'utf8'));break;} catch {await new Promise(r=>setTimeout(r,10));}
    }
    assert(pid>0); controller.abort(); await rejected;
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
    assert.deepEqual(await readdir(jobs),[]);
  });
});
