import { runAtlasJob } from './atlas';
import { serveWork } from './workPool';

serveWork(runAtlasJob, (layers) => layers.flat().map((d) => d.buffer));
