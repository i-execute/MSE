'use strict';

const { getInstruction } = require('./instruction-registry');

const MAX_METADATA_BYTES = 128 * 1024;
const MAX_FIELDS = 128;
const MAX_OPTIONS = 256;
const MAX_CAPTION_BYTES = 4096;
const ANSWER_INSTRUCTION_FORMAT = 'mse-typed-v1';

function agentType(body) {
  return body.type == null || body.type === '' ? 'multichoice' : body.type;
}

function nonAnswerableType(type) {
  const instruction = getInstruction(type);
  if (instruction.informational) return 'Information only. No answer field.';
  if (!instruction.known) return 'Unsupported question type';
  if (['ddmarker', 'ddimageortext', 'ordering'].includes(instruction.type)) return 'Use the original question for this interaction';
  return null;
}

function agentCacheMetadata(body) {
  for (const key of ['site', 'host']) {
    if (body[key] != null && (typeof body[key] !== 'string' || Buffer.byteLength(body[key], 'utf8') > 2048)) throw new TypeError('Invalid question site');
  }
  let identity = null;
  if (body.identity != null) {
    const value = body.identity;
    if (!(typeof value === 'number' || (typeof value === 'string' && value.trim())) || !Number.isFinite(Number(value))) throw new TypeError('Invalid question identity');
    identity = Math.abs(Number(value) | 0);
  }
  const context = {};
  if (body.context && typeof body.context === 'object' && !Array.isArray(body.context)) {
    if (typeof body.context.course === 'string') context.course = body.context.course.slice(0, 150);
    if (typeof body.context.quiz === 'string') context.quiz = body.context.quiz.slice(0, 150);
    if (Array.isArray(body.context.headings)) {
      context.headings = body.context.headings.filter((h) => typeof h === 'string' && h.trim() && h !== body.context.course && h !== body.context.quiz).slice(0, 2).map((h) => h.slice(0, 200));
    }
  }
  return { site: body.site || body.host || null, identity, context };
}

function agentQuestionData(body, imagesAvailable) {
  const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const caption = (value) => {
    if (typeof value !== 'string') throw new TypeError('Invalid question caption');
    if (Buffer.byteLength(value, 'utf8') > MAX_CAPTION_BYTES) throw new TypeError('question caption exceeds supported length');
    return value;
  };
  const strings = (value) => {
    if (value == null) return [];
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) throw new TypeError('Invalid question options');
    if (value.length > MAX_OPTIONS) throw new TypeError('too many question options');
    return value.map(caption);
  };
  const count = (value) => {
    if (value == null || value === '') return 0;
    const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isSafeInteger(n) || n < 0 || n > MAX_FIELDS) throw new TypeError('Invalid question field count');
    return n;
  };
  const list = (value) => {
    if (value == null) return [];
    if (!Array.isArray(value)) throw new TypeError('Invalid question fields');
    if (value.length > MAX_FIELDS) throw new TypeError('too many question fields');
    return value;
  };
  if (!record(body) || typeof body.question !== 'string' || !body.question.trim()) throw new TypeError('question is required');
  if (body.question.length > 4000) throw new TypeError('question exceeds supported length');
  if (body.multiple != null && typeof body.multiple !== 'boolean') throw new TypeError('Invalid choice mode');
  const type = getInstruction(agentType(body)).type;
  if (type === 'truefalse' && body.multiple === true) throw new TypeError('True/false requires single choice');
  const fields = list(body.fields).map((field) => {
    if (!record(field) || !['select', 'place', 'text'].includes(field.kind) || (field.label != null && typeof field.label !== 'string')) throw new TypeError('Invalid question field');
    return { kind: field.kind, label: caption(field.label || ''), options: strings(field.options) };
  });
  const selects = list(body.selects).map((group) => {
    if (!Array.isArray(group)) throw new TypeError('Invalid question options');
    return strings(group);
  });
  const { context } = agentCacheMetadata(body);
  if (Array.isArray(body.image) && body.image.length > 5) throw new TypeError('too many question images');
  const images = Array.isArray(body.image)
    ? body.image.map((entry) => ({ label: record(entry) && typeof entry.label === 'string' ? caption(entry.label) : '' }))
    : body.image ? [{ label: '' }] : [];
  return {
    type,
    question: body.question,
    options: strings(body.options),
    multiple: body.multiple === true,
    fields,
    selects,
    placesCount: count(body.placesCount),
    textCount: count(body.textCount),
    context,
    images,
    imagesAvailable: imagesAvailable === true
  };
}

function serializeAgentQuestionData(body, imagesAvailable) {
  const serialized = JSON.stringify(agentQuestionData(body, imagesAvailable));
  if (Buffer.byteLength(serialized, 'utf8') > MAX_METADATA_BYTES) throw new TypeError('question metadata exceeds supported size');
  return serialized;
}

function parseAgentEnvelope(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_METADATA_BYTES * 2) return null;
  let parsed;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  const own = (key) => Object.prototype.hasOwnProperty.call(parsed, key);
  if (own('error')) {
    if (keys.length !== 1) return null;
  } else if (!own('answer') || keys.some((key) => !['answer', 'confidence', 'reason'].includes(key))) return null;

  const seen = new Set();
  let depth = 0;
  let awaitingKey = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      const start = i;
      for (++i; i < text.length; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '"') break;
      }
      if (depth === 1 && awaitingKey) {
        const key = JSON.parse(text.slice(start, i + 1));
        if (seen.has(key)) return null;
        seen.add(key);
        awaitingKey = false;
      }
    } else if (ch === '{' || ch === '[') {
      depth++;
      if (depth === 1) awaitingKey = true;
    } else if (ch === '}' || ch === ']') {
      depth--;
    } else if (ch === ',' && depth === 1) {
      awaitingKey = true;
    }
  }
  return parsed;
}

function publicAnswerConfidence(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function publicAnswerReason(value) {
  let reason = typeof value === 'string' ? value.slice(0, 120) : '';
  if (/[\uD800-\uDBFF]$/.test(reason)) reason = reason.slice(0, -1);
  return reason || null;
}

const numericLiteral = '[+\\-−]?(?:\\d+(?:[.,]\\d*)?|[.,]\\d+)(?:[eE][+\\-−]?\\d+)?';
const unitToken = '[\\p{L}\\p{M}°%‰Ωµμ$€£¥₽][\\p{L}\\p{M}\\p{N}°%‰Ωµμ$€£¥₽/·⋅*^+\\-−²³]*';
const numericResponsePattern = new RegExp('^(?:' + numericLiteral + '(?:\\s*' + unitToken + ')?|(?:' + unitToken + '\\s+|[$€£¥₽]\\s*)' + numericLiteral + ')$', 'u');

function normalizeAgentAnswer(answerObj, body, { matchOption, normOpt }) {
  const fail = (message) => ({ ok: false, message });
  if (Object.prototype.hasOwnProperty.call(answerObj, 'error')) {
    return fail(typeof answerObj.error === 'string' && answerObj.error.trim() ? answerObj.error.slice(0, 160) : 'the agent reported an error');
  }
  const has = (key) => Object.prototype.hasOwnProperty.call(answerObj, key);
  if (has('confidence') && publicAnswerConfidence(answerObj.confidence) === null) return fail('the agent returned invalid confidence');
  if (has('reason') && typeof answerObj.reason !== 'string') return fail('the agent returned an invalid explanation');
  const confidence = publicAnswerConfidence(answerObj.confidence);
  const reasoning = publicAnswerReason(answerObj.reason);
  const options = Array.isArray(body.options) ? body.options : [];
  const fields = Array.isArray(body.fields) ? body.fields : [];
  const selects = Array.isArray(body.selects) ? body.selects : [];
  const type = getInstruction(agentType(body)).type;
  const drag = type === 'ddwtos' || (Number(body.placesCount) > 0 && options.length > 0);
  const textCount = Number(body.textCount) || 0;
  const flatChoices = !fields.length && !selects.length && !drag && options.length > 0;
  const structured = fields.length ? fields.length > 1 || fields[0].kind !== 'text' : !!(selects.length || drag || flatChoices || textCount > 1);
  let raw = answerObj.answer;
  const scalar = (v) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
  if (Array.isArray(raw)) {
    if (!structured || !raw.length || !raw.every((entry) => scalar(entry) && !String(entry).includes('|'))) return fail('the agent returned an unsupported answer format');
    raw = raw.map(String).join(' | ');
  } else if (scalar(raw)) {
    raw = String(raw);
  } else {
    return fail('the agent returned an unsupported answer format');
  }
  if (!raw.trim()) return fail('the agent did not pick an option');
  if (Buffer.byteLength(raw, 'utf8') > MAX_METADATA_BYTES) return fail('the agent answer exceeds supported size');
  if (type === 'truefalse' && (body.multiple || raw.includes('|'))) return fail('True/false requires one answer');
  if (!structured && ['calculated', 'calculatedsimple', 'numerical'].includes(type) && !numericResponsePattern.test(raw.trim())) return fail('the agent returned an invalid numerical answer');
  if (type === 'multianswer' && fields.length === 1 && fields[0].kind === 'text' && raw.includes('|')) return fail('wrong number of answers: expected 1');
  if (!structured) return { ok: true, answer: raw, isFuzzyMatched: false, confidence, reasoning };

  const answer = raw.trim();
  let parts = answer.split('|').map((part) => part.trim());
  if (parts.some((part) => !part)) return fail('wrong number of answers: empty answer slot');

  if (flatChoices && body.multiple && parts.length === 1 && !options.some((o) => normOpt(o) === normOpt(parts[0]))) {
    const commaParts = answer.split(/\s*,\s*|\s*;\s*|\n+/).map((part) => part.trim());
    if (commaParts.length > 1 && commaParts.every((part) => part && matchOption(part, options) !== null)) parts = commaParts;
  }

  const choiceLists = fields.length ? fields.filter((f) => f.kind !== 'text').map((f) => f.kind === 'select' ? f.options : options) : selects.length ? selects : [options];
  const lowered = parts.map((part) => part.toLowerCase());
  if (choiceLists.some((list) => Array.isArray(list) && list.some((candidate) => {
    if (!candidate.includes('|')) return false;
    const tokens = candidate.split('|').map((part) => part.trim().toLowerCase());
    return lowered.some((_, index) => tokens.every((token, offset) => lowered[index + offset] === token));
  }))) return fail('ambiguous option caption');

  const isFuzzyMatched = false;
  function choices(part, candidates, field) {
    if (!Array.isArray(candidates) || !candidates.length) return fail('the agent named an option that is not in the task');
    if (Buffer.byteLength(part, 'utf8') > MAX_CAPTION_BYTES) return fail('the agent answer exceeds supported size');
    const count = candidates.filter((caption) => caption.trim().toLowerCase() === part.toLowerCase()).length;
    if (count > 1) return fail('ambiguous option caption');
    let m = matchOption(part, candidates);
    if (!m && field) {
      let cleaned = part.replace(/^\d+[\.\)\:]\s+/, '').trim();
      if (typeof field.label === 'string' && field.label.trim()) {
        for (const delimiter of [':', '->', '→']) {
          const prefix = field.label + delimiter;
          const spaced = field.label + ' ' + delimiter;
          if (cleaned.startsWith(prefix) || cleaned.startsWith(spaced)) {
            cleaned = cleaned.slice(cleaned.startsWith(prefix) ? prefix.length : spaced.length).trim();
            break;
          }
        }
      }
      if (cleaned !== part && cleaned) m = matchOption(cleaned, candidates);
    }
    if (!m) return fail('the agent named an option that is not in the task');
    if (String(m).includes('|') || candidates.filter((caption) => normOpt(caption) === normOpt(String(m))).length > 1) return fail('ambiguous option caption');
    if (m.matched === 'fuzzy') return fail('the agent named an option that is not in the task');
    return { ok: true, answer: String(m) };
  }
  const result = [];
  if (fields.length) {
    if (parts.length !== fields.length) return fail('wrong number of answers: expected ' + fields.length + ', got ' + parts.length);
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      if (field.kind === 'text') result.push(parts[i]);
      else {
        const picked = choices(parts[i], field.kind === 'select' ? field.options : options, field);
        if (!picked.ok) return picked;
        result.push(picked.answer);
      }
    }
  } else if (selects.length) {
    if (parts.length !== selects.length) return fail('wrong number of dropdown answers');
    for (let i = 0; i < selects.length; i++) {
      const picked = choices(parts[i], selects[i]);
      if (!picked.ok) return picked;
      result.push(picked.answer);
    }
  } else if (drag) {
    const expected = Number(body.placesCount) || 1;
    if (parts.length !== expected) return fail('wrong number of drag answers');
    for (const part of parts) {
      const picked = choices(part, options);
      if (!picked.ok) return picked;
      result.push(picked.answer);
    }
  } else if (flatChoices) {
    if (!body.multiple && parts.length !== 1) return fail('agent picked multiple options');
    for (const part of parts) {
      const picked = choices(part, options);
      if (!picked.ok) return picked;
      if (result.includes(picked.answer)) return fail('ambiguous option caption');
      result.push(picked.answer);
    }
  } else {
    if (textCount > 1 && parts.length !== textCount) return fail('wrong number of text answers');
    result.push(...parts);
  }
  return { ok: true, answer: result.join(' | '), isFuzzyMatched, confidence, reasoning };
}

module.exports = Object.freeze({ agentType, nonAnswerableType, agentCacheMetadata, agentQuestionData, serializeAgentQuestionData, parseAgentEnvelope, publicAnswerConfidence, publicAnswerReason, normalizeAgentAnswer, ANSWER_INSTRUCTION_FORMAT, MAX_METADATA_BYTES, MAX_FIELDS, MAX_OPTIONS, MAX_CAPTION_BYTES });
