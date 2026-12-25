import * as React from 'react';
import { Popover, useFocusFinders, type PopoverProps } from '@fluentui/react-components';

/*
 * An open popover or dialog with a focus trap hides the rest of the page from
 * screen readers. Fluent shows it again 250 ms after closing, but not when the
 * last component with Fluent's focus handling is gone by then: the page stays
 * hidden. So from the first focus trap on, one component keeps it running.
 */

const keepers = new Set<(running: boolean) => void>();

function FocusHandling(): null {
  useFocusFinders();
  return null;
}

/** For components that outlast what they open: the table, a filter, the column chooser. */
export function FocusTrapKeeper(): React.ReactElement | null {
  const [running, setRunning] = React.useState(false);
  React.useEffect(() => {
    keepers.add(setRunning);
    return () => { keepers.delete(setRunning); };
  }, []);
  return running ? <FocusHandling /> : null;
}

/** For components with a focus trap that are only there while it is open. */
export function useFocusTrap(active = true): void {
  React.useEffect(() => {
    if (active) for (const setRunning of keepers) setRunning(true);
  }, [active]);
}

/**
 * A popover that is rendered only while it is open, and keeps the focus inside.
 * One that is always there passes a new `mountNode` on too late: the content
 * opens in the old one and is moved, which drops the focus. It is closed for
 * its first render, as Fluent checks content that is there from the start in
 * development, and that check fails on a `<select>` in happy-dom.
 */
export function TrapPopover(props: Omit<PopoverProps, 'open' | 'trapFocus'>): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  React.useLayoutEffect(() => setOpen(true), []);
  useFocusTrap();
  return <Popover {...props as PopoverProps} open={open} trapFocus />;
}
