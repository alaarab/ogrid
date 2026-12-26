import { parentPort } from 'node:worker_threads';
import { createDataValidator } from '../dataValidation';

parentPort?.once('message', (sources: string[]) => {
  let reads = 0;
  const validator = createDataValidator([], {
    items: [], columns: [{ columnId: 'value', name: 'Value' }],
    getValue: () => { reads++; },
  });
  const lists = sources.map(source => validator.listValues({ type: 'list', columnIds: ['value'], source }, 'value', 0));
  parentPort?.postMessage({ lists, reads });
});
