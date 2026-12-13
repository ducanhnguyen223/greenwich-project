import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, writeFile, readdir, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import fsPromises from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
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
import {spawn} from 'node:child_process';
const args=process.argv.slice(2), out=args[args.indexOf('--outdir')+1];
const input=args.at(-1), profile=fileURLToPath(args.find(x=>x.startsWith('-env:UserInstallation=')).slice(22));
if (!args.includes('--headless') || !args.includes('pdf:writer_pdf_Export') ||
    !fs.existsSync(profile) || fs.readFileSync(input).subarray(0,2).toString()!=='PK' ||
    (fs.statSync(input).mode&0o777)!==0o600) process.exit(7);
fs.writeFileSync(${JSON.stringify(join(root,'started'))},String(process.pid));
if (${JSON.stringify(mode)}.startsWith('orphan-')) {
 const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
 fs.writeFileSync(${JSON.stringify(join(root,'descendant'))},String(child.pid));child.unref();
}
if (${JSON.stringify(mode)}==='slow') {setInterval(()=>{},1000);}
else if (['error','orphan-error'].includes(${JSON.stringify(mode)})) {process.stderr.write('PRIVATE diagnostic');process.exit(9);}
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

for(const mode of ['orphan-error','orphan-ok']) {
  test('cleans surviving job descendants after '+mode+' launcher exit',async()=>{
    await fixture(mode,async({root,jobs,binary})=>{
      let pid;
      try {
        const convert=createPdfConverter({binary,tempRoot:jobs});
        if(mode==='orphan-error') await assert.rejects(convert(Buffer.from('PK')),errorCode('pdf_failed'));
        else assert.equal((await convert(Buffer.from('PK'))).subarray(0,5).toString(),'%PDF-');
        pid=Number(await readFile(join(root,'descendant'),'utf8')); assert(pid>0);
        const alive=()=>{
          try {return !/^Z/.test(execFileSync('ps',['-p',String(pid),'-o','stat='],{encoding:'utf8'}).trim());}
          catch {return false;}
        };
        for(let i=0;alive()&&i<50;i++) await new Promise(r=>setTimeout(r,10));
        assert.equal(alive(),false,'job descendant still running after launcher exit');
        assert.deepEqual(await readdir(jobs),[]);
      } finally {if(pid)try {process.kill(pid,'SIGKILL');}catch{}}
    });
  });
}

test('bounds the actual bytes read when output grows after its size check',async t=>{
  await fixture('ok',async({jobs,binary})=>{
    const original=fsPromises.stat;
    let grew=false;
    const hook=t.mock.method(fsPromises,'stat',async(file,...args)=>{
      const snapshot=await original(file,...args);
      if(String(file).endsWith('document.pdf')) {
        grew=true;
        await writeFile(file,Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(10*1024*1024,120),Buffer.from('\n%%EOF')]));
      }
      return snapshot;
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(createPdfConverter({binary,tempRoot:jobs})(Buffer.from('PK')),errorCode('pdf_invalid'));
      assert.equal(grew,true,'fixture must enlarge output between stat and read');
      assert.deepEqual(await readdir(jobs),[]);
    } finally {hook.mock.restore();syncBuiltinESMExports();}
  });
});
