import { serveWork } from '../land/workPool';
import { shadeDesk } from './shades';

serveWork(shadeDesk(), ({ line, near, far }) => [line.buffer, near.buffer, far.buffer]);
