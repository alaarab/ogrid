import * as React from 'react';
import { useFindReplacePanel } from '../hooks/useFindReplacePanel';
import { lazyPart } from '../utils/lazyPart';
import type { FindReplacePanelProps } from './BaseDataGridTable.types';

/**
 * Takes what is typed after Ctrl+F while the panel loads. It has another name than
 * the panel's own box, so that a test which looks for that one waits for it.
 */
function FindBox({ className, ...props }: FindReplacePanelProps & { className?: string }): React.ReactElement {
  const { findInputRef, onPanelKeyDown, onFindKeyDown } = useFindReplacePanel(props);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: as in the panel, Escape in the box closes it
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: as in the panel, Escape in the box closes it
    <div aria-busy="true" className={className} onKeyDown={onPanelKeyDown}>
      <input ref={findInputRef} type="text" aria-label="Find…" value={props.find.query} onChange={(e) => props.find.setQuery(e.target.value)} onKeyDown={onFindKeyDown} autoComplete="off" spellCheck={false} />
    </div>
  );
}

/**
 * A kit's Find & Replace panel, whose controls load when Find or Replace is first
 * opened. `styles` is its CSS module: taking the class out of it at the top of a file
 * would keep bundlers from leaving out the panel.
 */
export function createFindReplacePanel(load: () => Promise<React.ComponentType<FindReplacePanelProps>>, styles?: { readonly panel?: string }): React.ComponentType<FindReplacePanelProps> {
  const usePanel = lazyPart(load);
  return function FindReplacePanel(props) {
    const Panel = usePanel();
    const queryAtOpen = React.useRef(props.find.query);
    return Panel ? <Panel {...props} isTyping={props.find.query !== queryAtOpen.current} /> : <FindBox {...props} className={styles?.panel} />;
  };
}
