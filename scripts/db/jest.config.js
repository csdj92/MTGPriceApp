// Runs scripts/db/buildLorcanaDb.ts (see that file). Not part of `yarn test`.
module.exports = {
  preset: 'react-native',
  rootDir: '../..',
  testMatch: ['<rootDir>/scripts/db/buildLorcanaDb.ts'],
};
