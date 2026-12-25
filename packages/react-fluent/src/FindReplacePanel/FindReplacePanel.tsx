import { createFindReplacePanel } from '@alaarab/ogrid-react';
import styles from './FindReplacePanel.module.scss';

/** Find & Replace panel. Its controls load when Find or Replace is first opened. */
export const FindReplacePanel = /* @__PURE__ */ createFindReplacePanel(() => import('./FindReplacePanelContent').then((m) => m.FindReplacePanel), styles.panel);
