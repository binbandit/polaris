/**
 * @polaris/plugin-git — git tools (M1).
 *
 * Adopts Aider's git-native loop: every assistant edit is a commit, undo
 * is `git revert`, branches are first-class. No bespoke "checkpoint"
 * system to bug out (cf. cline #4388).
 *
 * Tools (planned):
 *   git.status, git.diff, git.log, git.commit, git.branch, git.revert
 *
 * Notably absent: `git.add` with no path filter — opencode's #3176 footgun
 * (45GB / 54k file `git add .` halts the system). We require explicit paths
 * and bound directory size before any add operation.
 */
export {};
