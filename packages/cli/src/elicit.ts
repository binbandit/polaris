import * as readline from 'node:readline/promises';
import pc from 'picocolors';
import type { ElicitationTransport } from '@polaris/sdk';

/**
 * TTY-based elicitation. Used by the run command when stdin is a TTY.
 *
 * Approval flow:
 *   y/yes → accept
 *   n/no  → decline
 *   d/details → re-prompt with the schema (if any) shown
 *   ^C / ^D / empty → cancel
 *
 * For non-approval prompts (a tool asking "what should the title be?"),
 * the user types the value. We only support text input here; structured
 * input is M2 (full schema-driven form).
 */
export function createTtyElicitation(): ElicitationTransport {
  return {
    async prompt(req) {
      // Non-TTY → deny. Headless callers can pass an explicit --yes flag
      // (planned) to allow specific tools without prompting.
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        return { action: 'decline' };
      }

      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        // Print a calm, copy-friendly approval block. No animations.
        process.stdout.write(`\n${pc.yellow('?')} ${req.message}\n`);
        if (req.schema) {
          process.stdout.write(pc.dim(`  schema: ${JSON.stringify(req.schema)}\n`));
        }
        process.stdout.write(pc.dim('  [y]es / [n]o / [d]etails: '));

        const answer = (await rl.question('')).trim().toLowerCase();
        if (answer === 'y' || answer === 'yes') return { action: 'accept' };
        if (answer === 'd' || answer === 'details') {
          process.stdout.write(pc.dim(`  full request: ${JSON.stringify(req, null, 2)}\n`));
          process.stdout.write(pc.dim('  [y]es / [n]o: '));
          const second = (await rl.question('')).trim().toLowerCase();
          if (second === 'y' || second === 'yes') return { action: 'accept' };
          return { action: 'decline' };
        }
        if (answer === '' || answer === 'cancel' || answer === 'q') {
          return { action: 'cancel' };
        }
        return { action: 'decline' };
      } finally {
        rl.close();
      }
    },
  };
}
