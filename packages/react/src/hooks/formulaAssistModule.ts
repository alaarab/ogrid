/**
 * Lazy loader for the formula editing help module (function metadata,
 * autocomplete, argument hints). The function descriptions are a sizable
 * table that only formula grids use, so they load on demand: when a grid with
 * formula help mounts (preload) or when an editor first needs them. If they
 * can't be loaded, formula help stays off; editing itself is unaffected.
 */
import { createLazyModule } from './lazyModule';

export type FormulaAssistModule = typeof import('@alaarab/ogrid-core/formula/assist');

export const formulaAssist = /* @__PURE__ */ createLazyModule<FormulaAssistModule>(() => import('@alaarab/ogrid-core/formula/assist'));
