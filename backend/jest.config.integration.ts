import type { JestConfigWithTsJest } from 'ts-jest';

const config: JestConfigWithTsJest = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: [
    '<rootDir>/test/integration/**/*.integration.spec.ts',
    '<rootDir>/test/chaos/**/*.spec.ts',
  ],
  globalSetup: '<rootDir>/test/helpers/global-setup.ts',
  maxWorkers: 1,
  testTimeout: 30_000,
  clearMocks: true,
  restoreMocks: true,
  verbose: true,
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.integration.json',
      },
    ],
  },
};

export default config;
