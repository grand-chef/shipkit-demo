'use strict';

// Registre des modèles gratuits vérifiés manuellement dans le catalogue
// OpenCode. Un modèle retiré n'est pas un repli : il ne ferait que masquer
// l'erreur. Date de vérification ci-dessous, à rafraîchir à chaque revue.

const VERIFIED_AT = '2026-11-27';

const RETIRED = [
  'opencode/glm-4.7-free',
  'opencode/kimi-k2.5-free',
];

const ACTIVE = [
  'opencode/big-pickle',
  'opencode/hy4-flash-free',
];

if (require.main === module) {
  process.stdout.write(`${ACTIVE.join('\n')}\n`);
}

module.exports = { VERIFIED_AT, ACTIVE, RETIRED };
