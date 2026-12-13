import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, stat, rm} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';

const messages = {
  pdf_unavailable:'Chưa có bộ chuyển PDF. Bạn vẫn có thể tải Word.',
  pdf_timeout:'Chuyển PDF quá thời gian. Hãy thử lại hoặc tải Word.',
  pdf_busy:'Bộ chuyển PDF đang bận. Hãy thử lại hoặc tải Word.',
  pdf_failed:'Không chuyển được PDF. Bạn vẫn có thể tải Word.',
  pdf_invalid:'Bộ chuyển chưa tạo được PDF hợp lệ. Bạn vẫn có thể tải Word.',
  pdf_cancelled:'Đã hủy chuyển PDF.',
};
export class PdfConversionError extends Error {
  code: keyof typeof messages;
  constructor(code: keyof typeof messages) {super(messages[code]);this.code=code;}
}

// Adapted from prototype render.ts c4d79c1: server-built DOCX only, not arbitrary uploads.
export function createPdfConverter({binary=process.env.SOFFICE_PATH || (process.platform==='darwin'
  ? '/Applications/LibreOffice.app/Contents/MacOS/soffice' : 'soffice'),
  timeoutMs=30000,tempRoot=tmpdir()} = {}) {
  let busy=false;
  return async (docx: Buffer, signal?: AbortSignal): Promise<Buffer> => {
    if (busy) throw new PdfConversionError('pdf_busy');
    if (signal?.aborted) throw new PdfConversionError('pdf_cancelled');
    busy=true;
    let folder: string | undefined;
    try {
      folder=await mkdtemp(join(tempRoot,'vanban-pdf-'));
      const profile=join(folder,'profile'), input=join(folder,'document.docx');
      await mkdir(profile,{mode:0o700});
      await writeFile(input,docx,{mode:0o600});
      if (signal?.aborted) throw new PdfConversionError('pdf_cancelled');
      await new Promise<void>((resolve,reject)=>{
        const child=spawn(binary,[`-env:UserInstallation=${pathToFileURL(profile).href}`,
          '--headless','--norestore','--convert-to','pdf:writer_pdf_Export','--outdir',folder!,input],
        {stdio:'ignore',detached:process.platform!=='win32'});
        let stopped: 'pdf_timeout' | 'pdf_cancelled' | undefined;
        let startupError: NodeJS.ErrnoException | undefined;
        const terminate=()=>{
          // Kill this job's POSIX process group, not any running desktop office instance.
          try {
            if (process.platform!=='win32' && child.pid) process.kill(-child.pid,'SIGKILL');
            else child.kill('SIGKILL');
          } catch { /* Already exited; close still settles the job. */ }
        };
        const stop=(code: typeof stopped)=>{stopped ||= code;terminate();};
        const abort=()=>stop('pdf_cancelled');
        const timer=setTimeout(()=>stop('pdf_timeout'),timeoutMs);
        signal?.addEventListener('abort',abort,{once:true});
        child.on('error',(error: NodeJS.ErrnoException)=>{startupError=error;});
        child.once('close',code=>{
          // A launcher can exit before its descendants: reclaim the whole job on every path.
          terminate();
          clearTimeout(timer); signal?.removeEventListener('abort',abort);
          if (stopped) reject(new PdfConversionError(stopped));
          else if (startupError) reject(new PdfConversionError(startupError.code==='ENOENT'?'pdf_unavailable':'pdf_failed'));
          else if (code!==0) reject(new PdfConversionError('pdf_failed'));
          else resolve();
        });
        if (signal?.aborted) abort();
      });
      const output=join(folder,'document.pdf');
      const size=(await stat(output)).size;
      if (size<500 || size>10*1024*1024) throw new PdfConversionError('pdf_invalid');
      const chunks: Buffer[]=[];
      let bytes=0;
      for await (const chunk of createReadStream(output)) {
        bytes+=chunk.length;
        if (bytes>10*1024*1024) throw new PdfConversionError('pdf_invalid');
        chunks.push(chunk);
      }
      const pdf=Buffer.concat(chunks,bytes);
      if (bytes<500 || pdf.subarray(0,5).toString()!=='%PDF-' || !pdf.subarray(-1024).includes(Buffer.from('%%EOF'))) {
        throw new PdfConversionError('pdf_invalid');
      }
      return pdf;
    } catch(error) {
      throw error instanceof PdfConversionError ? error : new PdfConversionError('pdf_failed');
    } finally {
      try {if (folder) await rm(folder,{recursive:true,force:true});} finally {busy=false;}
    }
  };
}

export const convertDocxToPdf=createPdfConverter();
