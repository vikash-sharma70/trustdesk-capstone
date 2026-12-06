import { testEnvironment } from './testEnv.js';

// Runs before each test file, before application modules read process.env.
Object.assign(process.env, testEnvironment());
