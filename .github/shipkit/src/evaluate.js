'use strict';

// Moteur de décision déterministe : aucune entrée ne peut devenir une action.
// Le modèle fournit des faits (signaux) ; seules les règles de la policy
// déterminent le verdict, les sièges et la possibilité d'approuver.

const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'schema', 'policy.schema.json'), 'utf8')
);

const RANK = { approves: 0, comments: 1, blocks: 2 };

function resolveRef(ref) {
  if (!ref.startsWith('#/')) throw new Error(`référence non locale : ${ref}`);
  return ref.slice(2).split('/').reduce((node, key) => node[key], SCHEMA);
}

function typeOk(value, type) {
  switch (type) {
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    default: return true;
  }
}

function validate(value, schema, where, errors) {
  if (schema.$ref) return validate(value, resolveRef(schema.$ref), where, errors);
  if (schema.type && !typeOk(value, schema.type)) {
    errors.push(`${where} : type ${schema.type} attendu`);
    return;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${where} : valeur interdite ${JSON.stringify(value)}`);
  }
  if (schema.minimum !== undefined && value < schema.minimum) {
    errors.push(`${where} : valeur inférieure au minimum`);
  }
  if (schema.maximum !== undefined && value > schema.maximum) {
    errors.push(`${where} : valeur supérieure au maximum`);
  }
  if (schema.type === 'object' && typeOk(value, 'object')) {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${where} : clé requise absente « ${key} »`);
    }
    for (const [key, child] of Object.entries(value)) {
      const property = (schema.properties || {})[key];
      if (!property) {
        if (schema.additionalProperties === false) {
          errors.push(`${where} : clé inconnue « ${key} »`);
        }
        continue;
      }
      validate(child, property, `${where}.${key}`, errors);
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, index) => validate(item, schema.items, `${where}[${index}]`, errors));
  }
}

function validatePolicy(policy) {
  const errors = [];
  validate(policy, SCHEMA, 'policy', errors);
  return errors;
}

function escapeRegex(char) {
  return /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
}

function globToRegex(pattern) {
  let out = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        while (pattern[i + 1] === '*') i += 1;
        if (pattern[i + 1] === '/') {
          i += 1;
          out += '(?:.*/)?';
        } else {
          out += '.*';
        }
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else if (char === '{') {
      const end = pattern.indexOf('}', i);
      if (end > i) {
        const parts = pattern.slice(i + 1, end).split(',');
        out += `(?:${parts.map((part) => part.split('').map(escapeRegex).join('')).join('|')})`;
        i = end;
      } else {
        out += '\\{';
      }
    } else {
      out += escapeRegex(char);
    }
  }
  return new RegExp(`${out}$`);
}

function matchesPaths(patterns, file) {
  const positive = patterns.filter((pattern) => !pattern.startsWith('!'));
  const negative = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));
  if (!positive.some((pattern) => globToRegex(pattern).test(file))) return false;
  return !negative.some((pattern) => globToRegex(pattern).test(file));
}

function splitTopLevel(expression, operator) {
  return expression.split(new RegExp(`\\s+${operator}\\s+`));
}

function coerce(raw, reference) {
  if (typeof reference === 'number') return Number(raw);
  if (typeof reference === 'boolean') return raw === 'true';
  return raw;
}

function evaluateCondition(expression, facts) {
  if (expression === undefined || expression === true) return true;
  if (expression === false) return false;
  if (typeof expression !== 'string') return false;

  const text = expression.trim();
  if (text === 'true') return true;
  if (text === 'false') return false;

  const orParts = splitTopLevel(text, 'OR');
  if (orParts.length > 1) return orParts.some((part) => evaluateCondition(part, facts));
  const andParts = splitTopLevel(text, 'AND');
  if (andParts.length > 1) return andParts.every((part) => evaluateCondition(part, facts));

  const match = text.match(/^([A-Za-z0-9_/-]+)\s*(>=|<=|!=|=|>|<)\s*(.+)$/);
  if (!match) return false;

  const [, key, operator, rawValue] = match;
  if (!(key in facts)) return false;

  const left = facts[key];
  let right = rawValue.trim();
  if ((right.startsWith('"') && right.endsWith('"')) ||
      (right.startsWith("'") && right.endsWith("'"))) {
    right = right.slice(1, -1);
  }
  right = coerce(right, left);

  switch (operator) {
    case '=': return left === right;
    case '!=': return left !== right;
    case '>': return left > right;
    case '>=': return left >= right;
    case '<': return left < right;
    case '<=': return left <= right;
    default: return false;
  }
}

function effectiveVerdict(rule, facts) {
  // Une règle explicitement en observe ne s'applique pas. Le mode observe
  // global, lui, calcule le verdict mais désactive l'application (canApprove).
  if (rule.mode === 'observe') return null;
  if (!evaluateCondition(rule.if, facts)) return null;
  let verdict = rule.verdict || null;
  for (const override of rule.override || []) {
    if (evaluateCondition(override.if, facts)) {
      verdict = override.verdict || verdict;
      break;
    }
  }
  return verdict;
}

function evaluate(policy, files, facts = {}) {
  const errors = validatePolicy(policy);
  if (errors.length > 0) {
    throw new Error(`policy invalide : ${errors.join(' ; ')}`);
  }

  const mode = policy.mode || 'enforce';
  const applicable = [];
  const reasons = [];

  for (const file of files || []) {
    const forThisFile = [];
    for (const rule of policy.rules) {
      if (!matchesPaths(rule.paths || [], file)) continue;
      const verdict = effectiveVerdict(rule, facts);
      if (verdict) forThisFile.push({ rule, verdict });
    }
    if (forThisFile.length === 0) {
      return {
        verdict: 'blocks',
        seats: 0,
        seatsFilled: false,
        mode,
        canApprove: false,
        matchedRules: [],
        reasons: [`aucune règle ne couvre ${file}`],
      };
    }
    applicable.push(...forThisFile);
  }

  let verdict = 'approves';
  let seats = 0;
  for (const { rule, verdict: candidate } of applicable) {
    if ((RANK[candidate.ai] ?? 2) > RANK[verdict]) verdict = candidate.ai;
    seats = Math.max(seats, Number(candidate.seats ?? 0));
  }

  if (verdict === 'blocks') reasons.push('une règle bloque la décision');
  if (applicable.length === 0) reasons.push('aucun fichier modifié');

  const seatsFilled = (Number(facts.approvals) || 0) >= seats;
  if (!seatsFilled) reasons.push(`${seats} siège(s) requis, ${facts.approvals || 0} fourni(s)`);

  return {
    verdict,
    seats,
    seatsFilled,
    mode,
    canApprove: mode === 'enforce' && verdict === 'approves' && seatsFilled,
    matchedRules: applicable.map(({ rule }) => rule.purpose),
    reasons,
  };
}

module.exports = { evaluate, validatePolicy, evaluateCondition, matchesPaths };
