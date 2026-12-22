// Files in the data folder that hold secrets are readable by the hub's own user only.
const fs = require('node:fs');
const path = require('node:path');

// Replaces a file in one step. A temporary file left by a crash is removed
// first, because its old permissions would otherwise be kept.
function writePrivate(file, data) {
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
}

// Tightens files saved by older versions. Some network drives and bind mounts
// don't allow it, which shouldn't keep the hub from starting.
function keepPrivate(...files) {
  for (const file of files) {
    try {
      const { mode } = fs.statSync(file);
      if (mode & 0o077) fs.chmodSync(file, mode & 0o700);
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`Couldn't make ${path.basename(file)} private: ${err.message}`);
    }
  }
}

module.exports = { writePrivate, keepPrivate };
