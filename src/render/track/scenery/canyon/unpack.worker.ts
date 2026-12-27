import { serveWork } from '../land/workPool';
import { buffersOf, runUnpack } from './unpack';

serveWork(runUnpack, buffersOf);
