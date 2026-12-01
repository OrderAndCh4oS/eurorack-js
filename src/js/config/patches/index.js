/**
 * Complete built-in patch catalogue for regression checks and profiling.
 * Browser library code imports TEST_PATCHES directly from ../test-patches.js.
 */
import { TEST_PATCHES } from '../test-patches.js';
import introductionDemo from './demo-introduction.js';

export const FACTORY_PATCHES = {
    ...TEST_PATCHES,
    [introductionDemo.name]: introductionDemo
};
