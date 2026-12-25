import { LiveDemo } from '../LiveDemo';
import { people, getRowId, editingColumns } from './demoData';
import { useEditableRows } from './useEditableRows';

function Inner() {
  const { OGrid } = require('@alaarab/ogrid-react-radix') as typeof import('@alaarab/ogrid-react-radix');
  return (
    <OGrid
      columns={editingColumns}
      {...useEditableRows(people)}
      getRowId={getRowId}
      editable
      defaultPageSize={10}
    />
  );
}

export default function UndoRedoDemo() {
  return (
    <LiveDemo height={420} title="Edit, paste, fill or delete cells, then Ctrl+Z to undo and Ctrl+Y to redo">
      {() => <Inner />}
    </LiveDemo>
  );
}
