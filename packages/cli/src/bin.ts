#!/usr/bin/env bun
import { runMain } from 'citty';
import { polarisCommand } from './commands/root.ts';

await runMain(polarisCommand);
