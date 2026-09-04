/**
 * Domain layer. Pure logic plus port definitions.
 *
 * Imports allowed: `@bvb/shared`, other files in `core/`, node built-ins.
 * Imports forbidden: `adapters/`, `markets/`. Enforced by ESLint.
 */
export * from './ports';
export * from './errors';
export * from './services/base-source-adapter';
export * from './services/entity-resolver';
export * from './services/classify-matches';
export * from './services/clustering-service';
export * from './services/entity-tagging-service';
export * from './services/classification-service';
