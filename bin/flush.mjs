#!/usr/bin/env node
// Sends the pending events of one linked repository. Started by the hook.

import { readLinks } from '../lib/config.mjs';
import { flush, log } from '../lib/queue.mjs';

const root = process.argv[2];
const link = readLinks()[root];
if (link) {
  await flush({ root, ...link });
} else {
  log('flush: repository no longer linked');
}
