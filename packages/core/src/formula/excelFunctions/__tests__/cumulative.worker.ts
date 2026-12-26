import { parentPort } from 'node:worker_threads';
import { calculate } from './cases';

parentPort?.postMessage(['CUMIPMT', 'CUMPRINC'].map(name => calculate(`${name}(0.01,2E16,100,1E16,1E16,0)`)));
