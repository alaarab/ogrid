import { axe } from 'jest-axe';
import { OGrid } from '../OGrid/OGrid';
import { createAccessibleNameTests } from '@alaarab/ogrid-react/testing';

describe('OGrid accessible names', () => {
  createAccessibleNameTests(OGrid, axe);
});
