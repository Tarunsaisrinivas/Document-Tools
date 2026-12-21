const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const layouts = {
  win32: { soffice: 'libreoffice/program/soffice.exe', qpdf: 'qpdf/bin/qpdf.exe', gs: 'ghostscript/bin/gswin64c.exe' },
  darwin: { soffice: 'libreoffice/LibreOffice.app/Contents/MacOS/soffice', qpdf: 'qpdf/bin/qpdf', gs: 'ghostscript/bin/gs' },
  linux: { soffice: 'libreoffice/program/soffice', qpdf: 'qpdf/bin/qpdf', gs: 'ghostscript/bin/gs' }
};
function resolveEngine(name) {
  const relative = layouts[process.platform]?.[name];
  if (!relative) throw new Error('Unsupported engine or platform');
  const base = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../../resources');
  const executable = path.join(base, 'binaries', process.platform, relative);
  if (!fs.existsSync(executable)) throw new Error(`Bundled engine missing: ${executable}. See README.md for runtime setup.`);
  return executable;
}
module.exports = { resolveEngine };
