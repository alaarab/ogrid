import type React from 'react';
import { useState, useCallback } from 'react';
import { LiveDemo } from '../LiveDemo';

interface Row {
  id: string;
  revenue: number;
  cost: number;
  profit: number;
}

const initialData: Row[] = [
  { id: 'r1', revenue: 1200, cost: 800, profit: 0 },
  { id: 'r2', revenue: 3400, cost: 1500, profit: 0 },
  { id: 'r3', revenue: 2100, cost: 900, profit: 0 },
  { id: 'r4', revenue: 0, cost: 0, profit: 0 },
];

const totalStyle = (row: Row): React.CSSProperties =>
  row.id === 'r4'
    ? { fontWeight: 700 }
    : {};

function Inner() {
  const { OGrid } = require('@alaarab/ogrid-react-radix') as typeof import('@alaarab/ogrid-react-radix');
  type ICellValueChangedEvent = import('@alaarab/ogrid-react-radix').ICellValueChangedEvent<Row>;
  type IColumnDef = import('@alaarab/ogrid-react-radix').IColumnDef<Row>;

  const formulaColumns: IColumnDef[] = [
    { columnId: 'revenue', name: 'Revenue', type: 'numeric', editable: true, cellStyle: totalStyle },
    { columnId: 'cost', name: 'Cost', type: 'numeric', editable: true, cellStyle: totalStyle },
    { columnId: 'profit', name: 'Profit', type: 'numeric', editable: true, cellStyle: totalStyle },
  ];

  const [data, setData] = useState<Row[]>(() => initialData.map((r) => ({ ...r })));

  const handleChange = useCallback((event: ICellValueChangedEvent) => {
    setData((prev) =>
      prev.map((row) =>
        row.id === event.item.id ? { ...row, [event.columnId]: event.newValue } : row
      )
    );
  }, []);

  return (
    <OGrid
      columns={formulaColumns}
      data={data}
      getRowId={(r: Row) => r.id}
      editable
      formulas
      onCellValueChanged={handleChange}
      initialFormulas={[
        { col: 2, row: 0, formula: '=A1-B1' },
        { col: 2, row: 1, formula: '=A2-B2' },
        { col: 2, row: 2, formula: '=A3-B3' },
        { col: 0, row: 3, formula: '=SUM(A1:A3)' },
        { col: 1, row: 3, formula: '=SUM(B1:B3)' },
        { col: 2, row: 3, formula: '=SUM(C1:C3)' },
      ]}
      defaultSortModel={[]}
      columnChooser={false}
      statusBar
    />
  );
}

export default function FormulasDemo() {
  return (
    <LiveDemo height={380} title="Change A1 from 1,200 to 1,500 and watch Profit (C1) and the totals in row 4 update.">
      {() => <Inner />}
    </LiveDemo>
  );
}
