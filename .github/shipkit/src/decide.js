'use strict';

// Adaptateur sans effet de bord : policy + signaux → décision JSON.
// Aucun appel réseau, aucune mutation de fichier, aucun appel à gh.

const fs = require('node:fs');
const YAML = require('yaml');
const { evaluate, validatePolicy } = require('./evaluate.js');

function sanitizeSignals(signals = {}) {
  const facts = {};
  for (const [key, value] of Object.entries(signals)) {
    // Seuls les noms de faits sont acceptés. Les clés de contrôle
    // (verdict, ai, seats, mode) sont ignorées par construction.
    if (/^[A-Za-z0-9_/-]+$/.test(key)) facts[key] = value;
  }
  return facts;
}

function decide({ policy, files = [], signals = {} }) {
  const errors = validatePolicy(policy);
  if (errors.length > 0) {
    return {
      version: 1,
      verdict: 'blocks',
      seats: 0,
      seatsFilled: false,
      mode: 'observe',
      canApprove: false,
      matchedRules: [],
      reasons: [`policy invalide : ${errors.join(' ; ')}`],
    };
  }

  const result = evaluate(policy, files, sanitizeSignals(signals));
  return {
    version: 1,
    verdict: result.verdict,
    seats: result.seats,
    seatsFilled: result.seatsFilled,
    mode: result.mode,
    canApprove: result.canApprove,
    matchedRules: result.matchedRules,
    reasons: result.reasons,
  };
}

module.exports = { decide };

if (require.main === module) {
  try {
    const argv = process.argv.slice(2);
    const options = {};
    for (let i = 0; i < argv.length; i += 2) {
      if (!argv[i].startsWith('--')) throw new Error(`option invalide : ${argv[i]}`);
      options[argv[i].slice(2)] = argv[i + 1];
    }
    if (!options.policy || !options.files) {
      throw new Error('usage : decide.js --policy FICHIER --files FICHIER [--review pass|fail] [--approvals N]');
    }

    const policy = YAML.parse(fs.readFileSync(options.policy, 'utf8'));
    const files = fs.readFileSync(options.files, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const signals = {};
    if (options.review !== undefined) signals.review = options.review;
    if (options.approvals !== undefined) signals.approvals = Number(options.approvals);

    process.stdout.write(`${JSON.stringify(decide({ policy, files, signals }), null, 2)}\n`);
  } catch (error) {
    console.error(`shipkit decide: ${error.message}`);
    process.exitCode = 1;
  }
}
