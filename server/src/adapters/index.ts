/**
 * Adapter layer. Concrete implementations of the ports in `core/ports.ts`:
 * RSS and HTML source adapters, the Claude classifier, the Expo push gateway,
 * the Postgres repositories, and their in-memory test fakes.
 *
 * Adapters import from `core/` freely. Nothing in `core/` imports from here.
 */
export * from './postgres';
export * from './memory';
export * from './logging';
export * from './http';
export * from './sources';
export * from './scheduler';
export * from './embedding';
export * from './analysis';
