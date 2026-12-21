const fs = require('node:fs/promises');
const { PDFDocument, StandardFonts, degrees, rgb } = require('pdf-lib');
const { createCanvas, DOMMatrix, ImageData, Path2D } = require('@napi-rs/canvas');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fonts = {
  Helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique],
  Times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic],
  Courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique],
};
function number(v, min, max, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}
function settings(o = {}) {
  if (!o || typeof o !== 'object') throw Error('Invalid watermark settings');
  const text = typeof o.text === 'string' ? o.text.trim() : '';
  if (text.length > 200 || /[\r\n]/.test(text)) throw Error('Use a single line of up to 200 characters');
  return { text, size: number(o.size,8,150,48), angle: number(o.angle,-180,180,-45), opacity: number(o.opacity,5,100,35)/100,
    x: number(o.x,0,1,.5), y: number(o.y,0,1,.5), color: /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : '#64748b',
    font: Object.hasOwn(fonts,o.font) ? o.font : 'Helvetica', style: ['regular','bold','italic'].includes(o.style) ? o.style : 'regular',
    scope: ['all','current','range'].includes(o.scope) ? o.scope : 'all', range: String(o.range ?? ''), page: o.page ?? 1 };
}
function pages(o, count) {
  if (o.scope === 'all') return new Set(Array.from({length:count},(_,i)=>i+1));
  const range = o.scope === 'current' ? String(o.page) : o.range;
  const result = new Set();
  for (const part of range.split(',')) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
    if (!m) throw Error('Enter pages such as 1-3, 5');
    const a=Number(m[1]), b=Number(m[2] || m[1]);
    if (a<1 || b<a || b>count) throw Error('Page range is outside the document');
    for(let i=a;i<=b;i++) result.add(i);
  }
  return result;
}
async function stamp(doc, o, selected) {
  if (!o.text) return;
  const font = await doc.embedFont(fonts[o.font][['regular','bold','italic'].indexOf(o.style)]);
  let tw;
  try { tw=font.widthOfTextAtSize(o.text,o.size); } catch { throw Error('This font supports Latin/WinAnsi text only'); }
  const h=font.heightAtSize(o.size,{descender:false});
  const color=rgb(...[1,3,5].map(i=>parseInt(o.color.slice(i,i+2),16)/255));
  for(const [i,p] of doc.getPages().entries()) {
    if(!selected.has(i+1)) continue;
    const b=p.getCropBox();
    const r=((p.getRotation().angle%360)+360)%360;
    const W=r%180 ? b.height:b.width, H=r%180 ? b.width:b.height;
    const a=-o.angle*Math.PI/180, c=Math.cos(a), s=Math.sin(a);
    const hw=(Math.abs(c)*tw+Math.abs(s)*h)/2, hh=(Math.abs(s)*tw+Math.abs(c)*h)/2;
    const fit=(v,extent,half)=>half*2>=extent ? extent/2 : Math.max(half,Math.min(extent-half,v));
    const cx=fit(o.x*W,W,hw), cy=fit((1-o.y)*H,H,hh);
    const u=cx-c*tw/2+s*h/2, v=cy-s*tw/2-c*h/2;
    const [x,y]=r===90?[b.width-v,u]:r===180?[b.width-u,b.height-v]:r===270?[v,b.height-u]:[u,v];
    p.drawText(o.text,{x:b.x+x,y:b.y+y,size:o.size,font,color,opacity:o.opacity,rotate:degrees(r-o.angle)});
  }
}
async function build(input, raw, previewPage) {
  const o=settings(raw);
  const doc=input ? await PDFDocument.load(await fs.readFile(input)) : await PDFDocument.create();
  if(!input) doc.addPage([595.28,841.89]);
  const count=doc.getPageCount();
  const chosen=input ? pages(o,count) : new Set([1]);
  if(previewPage !== undefined) {
    if(!Number.isInteger(previewPage)||previewPage<1||previewPage>count) throw Error('Invalid preview page');
    await stamp(doc,o,new Set(chosen.has(previewPage)?[previewPage]:[]));
  } else {
    if(!o.text) throw Error('Enter watermark text');
    await stamp(doc,o,chosen);
  }
  return {bytes:await doc.save(),count};
}
async function render(input, raw, page=1) {
  for(const [key,value] of Object.entries({DOMMatrix,ImageData,Path2D})) if(!globalThis[key] && value) globalThis[key]=value;
  const {bytes,count}=await build(input,raw,page);
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const root=path.resolve(path.dirname(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')), '../..');
  const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,standardFontDataUrl:path.join(root,'standard_fonts')+path.sep,cMapUrl:path.join(root,'cmaps')+path.sep,cMapPacked:true});
  try {
    const doc=await task.promise, p=await doc.getPage(page), base=p.getViewport({scale:1});
    const viewport=p.getViewport({scale:Math.min(1000/base.width,1400/base.height)});
    const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
    await p.render({canvasContext:canvas.getContext('2d'),viewport,background:'#ffffff'}).promise;
    return {uri:canvas.toDataURL('image/png'),width:base.width,height:base.height,count};
  } finally {await task.destroy();}
}
module.exports={build,render};
