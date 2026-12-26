'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { TextDecoder } = require('node:util');

const VERSION = 2;
const MAX_FILE_BYTES = 16 * 1024;
const DEFAULT_DIR = path.join(__dirname, 'instructions');
const CORE_TYPES = Object.freeze([
  'calculated', 'calculatedmulti', 'calculatedsimple', 'ddwtos', 'ddmarker',
  'ddimageortext', 'description', 'essay', 'match', 'multianswer', 'multichoice',
  'ordering', 'shortanswer', 'numerical', 'randomsamatch', 'gapselect', 'truefalse'
]);
const CORE_SET = new Set(CORE_TYPES);
const ALIASES = Object.freeze(Object.assign(Object.create(null), { matching: 'match' }));
const TYPE_FILES = Object.freeze(CORE_TYPES.map((_, index) => `type-${String(index + 1).padStart(2, '0')}.md`));
const FALLBACK_FILE = 'type-18.md';
const FALLBACK_LAYER1 = Object.freeze(['dragdrop', 'multichoiceset', 'gapfill']);
const FILE_SET = new Set([...TYPE_FILES, FALLBACK_FILE]);
const OWN = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function exactKeys(value, expected) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every((key) => OWN(value, key));
}

function sameIdentity(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

function sameTimes(a, b) {
  return a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function readFixedText(directory, filename, verifyDirectory) {
  if (filename !== 'manifest.json' &&
      !FILE_SET.has(filename)) {
    throw new Error('Invalid instruction filename');
  }
  verifyDirectory();
  const file = path.join(directory, filename);
  const entry = fs.lstatSync(file, { bigint: true });
  if (!entry.isFile() || entry.size < 1n || entry.size > BigInt(MAX_FILE_BYTES)) {
    throw new Error('Invalid instruction file: ' + filename);
  }
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    verifyDirectory();
    if (!stat.isFile() || !sameIdentity(stat, entry) || !sameTimes(stat, entry) ||
        stat.size !== entry.size || stat.size > BigInt(MAX_FILE_BYTES)) {
      throw new Error('Instruction file changed: ' + filename);
    }
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    let read = 0;
    while (read < buffer.length) {
      const count = fs.readSync(fd, buffer, read, buffer.length - read, null);
      if (count === 0) break;
      read += count;
    }
    const after = fs.fstatSync(fd, { bigint: true });
    verifyDirectory();
    if (BigInt(read) !== stat.size || read > MAX_FILE_BYTES || after.size !== stat.size ||
        !sameTimes(after, stat)) {
      throw new Error('Instruction file changed or exceeded its limit: ' + filename);
    }
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, read));
    } catch {
      throw new Error('Instruction file is not valid UTF-8: ' + filename);
    }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
      throw new Error('Unexpected control characters in instruction: ' + filename);
    }
    if (!text.trim()) throw new Error('Empty instruction: ' + filename);
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

function validateManifest(manifest) {
  if (!exactKeys(manifest, ['version', 'types', 'aliases', 'fallback']) || manifest.version !== VERSION ||
      !Array.isArray(manifest.types) || manifest.types.length !== CORE_TYPES.length ||
      !exactKeys(manifest.aliases, Object.keys(ALIASES))) {
    throw new Error('Invalid instruction manifest');
  }
  CORE_TYPES.forEach((type, index) => {
    const record = manifest.types[index];
    if (!exactKeys(record, ['type', 'file', 'informational']) || record.type !== type ||
        record.file !== TYPE_FILES[index] || record.informational !== (type === 'description')) {
      throw new Error('Invalid instruction manifest entry: ' + type);
    }
  });
  if (!exactKeys(manifest.fallback, ['file', 'layer1']) || manifest.fallback.file !== FALLBACK_FILE ||
      !Array.isArray(manifest.fallback.layer1) || JSON.stringify(manifest.fallback.layer1) !== JSON.stringify(FALLBACK_LAYER1)) {
    throw new Error('Invalid fallback instruction entry');
  }
  for (const alias of Object.keys(ALIASES)) {
    if (manifest.aliases[alias] !== ALIASES[alias]) {
      throw new Error('Invalid instruction alias: ' + alias);
    }
  }
}

function normalizeInstructionType(type) {
  if (typeof type !== 'string' || type.length > 64) return null;
  const candidate = type.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]*$/.test(candidate)) return null;
  if (CORE_SET.has(candidate)) return candidate;
  return OWN(ALIASES, candidate) ? ALIASES[candidate] : null;
}

function loadInstructionRegistry(options = {}) {
  if (!exactKeys(options, []) && !exactKeys(options, ['directory'])) {
    throw new TypeError('Invalid instruction registry configuration');
  }
  if (OWN(options, 'directory') && (typeof options.directory !== 'string' || !options.directory.trim())) {
    throw new TypeError('Instruction registry directory must be a nonempty string');
  }
  const directory = OWN(options, 'directory') ? path.resolve(options.directory) : DEFAULT_DIR;
  const directoryEntry = fs.lstatSync(directory, { bigint: true });
  if (!directoryEntry.isDirectory()) throw new Error('Invalid instruction registry directory');
  let directoryFd;
  let fallback;
  const records = Object.create(null);
  try {
    let readDirectory = fs.realpathSync(directory);
    function verifyDirectory() {
      const current = fs.lstatSync(directory, { bigint: true });
      if (!current.isDirectory() || !sameIdentity(current, directoryEntry) || !sameTimes(current, directoryEntry)) {
        throw new Error('Instruction registry directory changed');
      }
      if (directoryFd !== undefined && !sameIdentity(fs.statSync(readDirectory, { bigint: true }), directoryEntry)) {
        throw new Error('Instruction registry directory changed');
      }
      if (directoryFd === undefined && !sameIdentity(fs.lstatSync(readDirectory, { bigint: true }), directoryEntry)) {
        throw new Error('Instruction registry directory changed');
      }
    }
    if (process.platform === 'linux') {
      directoryFd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
      const opened = fs.fstatSync(directoryFd, { bigint: true });
      if (!opened.isDirectory() || !sameIdentity(opened, directoryEntry) || !sameTimes(opened, directoryEntry)) {
        throw new Error('Instruction registry directory changed');
      }
      readDirectory = '/proc/self/fd/' + directoryFd;
    }
    verifyDirectory();
    const manifestText = readFixedText(readDirectory, 'manifest.json', verifyDirectory);
    const manifest = JSON.parse(manifestText);
    const compactManifest = manifestText.replace(/("(?:[^"\\]|\\.)*")|[\t\n\r ]+/g, (match, quoted) => quoted || '');
    if (compactManifest !== JSON.stringify(manifest)) throw new Error('Non-canonical or duplicate manifest keys');
    validateManifest(manifest);
    for (const [index, type] of CORE_TYPES.entries()) {
      const file = TYPE_FILES[index];
      records[type] = Object.freeze({
        type,
        file,
        known: true,
        informational: type === 'description',
        text: readFixedText(readDirectory, file, verifyDirectory)
      });
    }
    fallback = Object.freeze({ type: null, file: FALLBACK_FILE, known: false, informational: false, text: readFixedText(readDirectory, FALLBACK_FILE, verifyDirectory) });
    verifyDirectory();
  } finally {
    if (directoryFd !== undefined) fs.closeSync(directoryFd);
  }
  Object.freeze(records);

  function getInstruction(type) {
    const canonical = normalizeInstructionType(type);
    return canonical === null ? fallback : records[canonical];
  }

  function buildInstruction(type) {
    return getInstruction(type).text;
  }

  return Object.freeze({ version: VERSION, types: CORE_TYPES, aliases: ALIASES,
    getInstruction, normalizeInstructionType, buildInstruction });
}

let defaultRegistry;
function getDefaultRegistry() {
  if (!defaultRegistry) defaultRegistry = loadInstructionRegistry();
  return defaultRegistry;
}

function getInstruction(type) {
  return getDefaultRegistry().getInstruction(type);
}

function buildInstruction(type) {
  return getDefaultRegistry().buildInstruction(type);
}

module.exports = Object.freeze({
  loadInstructionRegistry, normalizeInstructionType, getInstruction, buildInstruction,
  VERSION, CORE_TYPES, MAX_FILE_BYTES
});
