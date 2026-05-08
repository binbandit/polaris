import { defineCommand } from 'citty';
import pc from 'picocolors';
import { loadSkillsDir, type Skill } from '@polaris/sdk';

export const skillsCommand = defineCommand({
  meta: {
    name: 'skills',
    description: 'Inspect skills loaded from .polaris/skills and .claude/skills.',
  },
  subCommands: {
    list: defineCommand({
      meta: { name: 'list', description: 'List skills in the current project.' },
      async run() {
        const r = loadSkillsDir(process.cwd());
        if (r.skills.length === 0) {
          console.log(pc.dim('No skills loaded.'));
          console.log(
            pc.dim('Drop a SKILL.md into .polaris/skills/<name>/ or .claude/skills/<name>/.'),
          );
        } else {
          for (const s of r.skills) {
            const flags: string[] = [];
            if (s.always) flags.push('always');
            if (s.userInvocable) flags.push('user-invocable');
            if (s.disableModelInvocation) flags.push('user-only');
            const flagStr = flags.length > 0 ? pc.dim(`  [${flags.join(', ')}]`) : '';
            console.log(`${pc.cyan(s.name)}${flagStr}`);
            console.log(`  ${pc.dim(s.description)}`);
            console.log(`  ${pc.dim('source:')} ${s.source}`);
          }
        }
        for (const d of r.diagnostics) {
          const tag = d.severity === 'error' ? pc.red('[error]') : pc.yellow('[warn]');
          console.log(`${tag} ${d.source}: ${d.message}`);
        }
      },
    }),
    show: defineCommand({
      meta: { name: 'show', description: 'Print a skill\'s frontmatter + body.' },
      args: { name: { type: 'positional', required: true } },
      async run({ args }) {
        const r = loadSkillsDir(process.cwd());
        const s = r.skills.find((sk: Skill) => sk.name === args.name);
        if (!s) {
          console.error(pc.red(`No skill '${args.name}' loaded in this project.`));
          console.error(pc.dim('Run `polaris skills list` to see what is available.'));
          process.exit(1);
        }
        console.log(pc.cyan(s.name) + pc.dim(` — ${s.description}`));
        if (s.whenToUse) console.log(pc.dim(`When: ${s.whenToUse}`));
        if (s.allowedTools?.length) console.log(pc.dim(`Tools: ${s.allowedTools.join(', ')}`));
        if (s.paths?.length) console.log(pc.dim(`Paths: ${s.paths.join(', ')}`));
        if (s.always) console.log(pc.dim('Always active.'));
        console.log(pc.dim(`Source: ${s.source}`));
        console.log('');
        console.log(s.body);
      },
    }),
  },
});
