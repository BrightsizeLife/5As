/**
 * The belief engine's public surface.
 *
 * Everything the rest of the app is allowed to know about the maths passes
 * through this file. Nothing in `src/engine` imports from outside `src/engine`,
 * which is what makes the whole directory testable in isolation — and what
 * makes it possible to say, with a straight face, that the calculations have
 * been checked.
 */

export * from './types';
export * from './special';
export * from './grid';
export * from './quality';
export * from './pooling';
export * from './context';
export * from './update';
export * from './decision';
